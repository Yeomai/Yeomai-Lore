import { randomInt } from "node:crypto";
import { AppError, badRequest, conflict, newId } from "@lore-portal/shared";
import { isoAfterSeconds, nowIso, withTransaction, type Database, type QueryExecutor } from "../db/index.ts";
import type { AppConfig } from "../config.ts";
import type { Mailer } from "./mailer.ts";
import { hashPassword, verifyPassword } from "./password.ts";
import { hashToken } from "./random.ts";

const TTL_SECONDS = 600;
const RESEND_SECONDS = 60;
const MAX_ATTEMPTS = 5;
const invalidCode = () => badRequest("Invalid or expired registration code");

// Keep the hourly send history when registration or SMTP is switched off.
export async function invalidateRegistrationCodes(db: QueryExecutor) {
  await db.query(
    "UPDATE registration_codes SET code_hash = NULL, expires_at = NULL WHERE expires_at IS NOT NULL",
  );
}

export async function sendRegistrationCode(
  db: Database,
  config: AppConfig,
  mailer: Mailer,
  email: string,
) {
  const id = newId();
  const emailHash = hashToken(email);
  // Reserve before sending. Keep rate-limit history even for failed deliveries.
  await withTransaction(db, async (client) => {
    const counts = await client.query<{ count: number; latest: string | null }>(
      `SELECT count(*) AS count, max(requested_at) AS latest FROM registration_codes
        WHERE email_hash = $1 AND requested_at > $2`,
      [emailHash, isoAfterSeconds(-3600)],
    );
    const { count, latest } = counts.rows[0]!;
    if (count >= 5 || (latest && latest > isoAfterSeconds(-RESEND_SECONDS))) {
      throw new AppError("rate_limited", 429, "Registration code cooldown");
    }
    await client.query(
      "UPDATE registration_codes SET code_hash = NULL, expires_at = NULL WHERE email_hash = $1",
      [emailHash],
    );
    await client.query(
      `INSERT INTO registration_codes (id, email_hash, requested_at, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [id, emailHash, nowIso(), isoAfterSeconds(TTL_SECONDS)],
    );
  });

  const code = randomInt(1_000_000).toString().padStart(6, "0");
  const hash = await hashPassword(code);
  // The disabled mailer logs message bodies. Never pass a code to it.
  if (!config.smtpUrl) throw conflict("Registration verification settings changed");
  try {
    await mailer.send(email, "Lore 注册验证码 / Registration code", {
      text: `Lore 注册验证码 / Registration code: ${code}\n\n验证码 10 分钟内有效，请勿转发。如非本人操作，请忽略此邮件。\nThis code expires in 10 minutes. Do not share it. Ignore this email if you did not request it.`,
    });
  } catch {
    throw new AppError("internal", 503, "Could not send registration code");
  }

  // A slow SMTP response must never reactivate a superseded request.
  const activated = await db.query(
    `UPDATE registration_codes SET code_hash = $2
      WHERE id = $1 AND expires_at > $3 AND code_hash IS NULL`,
    [id, hash, nowIso()],
  );
  if (!activated.rowCount) throw invalidCode();
  return { resendAfterSeconds: RESEND_SECONDS };
}

export async function verifyRegistrationCode(db: Database, email: string, code?: string) {
  if (!code) throw badRequest("Registration code required");
  if (!/^\d{6}$/.test(code)) throw invalidCode();
  // Reserve an attempt atomically, including across concurrent requests.
  const result = await db.query<{ id: string; code_hash: string }>(
    `UPDATE registration_codes SET attempts = attempts + 1
      WHERE email_hash = $1 AND code_hash IS NOT NULL AND expires_at > $2
        AND attempts < $3 RETURNING id, code_hash`,
    [hashToken(email), nowIso(), MAX_ATTEMPTS],
  );
  const row = result.rows[0];
  if (!row || !(await verifyPassword(row.code_hash, code))) throw invalidCode();
  return row.id;
}

// Consume inside the user creation transaction. Recheck expiry and resends
// after asynchronous password hashing, and reject concurrent reuse.
export async function consumeRegistrationCode(client: QueryExecutor, id: string) {
  const consumed = await client.query(
    `UPDATE registration_codes SET code_hash = NULL, expires_at = NULL
      WHERE id = $1 AND code_hash IS NOT NULL AND expires_at > $2`,
    [id, nowIso()],
  );
  if (!consumed.rowCount) throw invalidCode();
}
