import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { invalidateRegistrationCodes } from "../src/auth/registration-codes.ts";
import { SessionService } from "../src/auth/session.ts";
import { loadConfig } from "../src/config.ts";
import { createDatabase, isoAfterSeconds } from "../src/db/index.ts";
import { migrate } from "../src/db/migrate.ts";
import { seedInitialAdmin } from "../src/db/seed.ts";
import { setUserRegistrationEnabled } from "../src/settings.ts";

describe("email verification for public registration", () => {
  const smtp = "smtp://127.0.0.1:45250";
  const user = { username: "alice", email: "alice@example.com", password: "password" };
  let directory: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDatabase>;
  let codes: string[];
  let fail: boolean;

  beforeEach(async () => {
    directory = mkdtempSync(path.join(tmpdir(), "lore-email-"));
    db = createDatabase(path.join(directory, "portal.sqlite"));
    await migrate(db);
    const config = loadConfig({ NODE_ENV: "test", SMTP_URL: smtp });
    await seedInitialAdmin(db, config);
    codes = [];
    fail = false;
    app = await buildApp({
      config, db, session: new SessionService(db, config), logger: false,
      mailer: {
        async send(_to: string, _subject: string, body: { text: string }) {
          codes.push(body.text.match(/\b\d{6}\b/)![0]);
          if (fail) throw new Error("private SMTP error");
        },
      },
    } as never);
  });

  afterEach(async () => {
    await app.close();
    await db.end();
    rmSync(directory, { recursive: true, force: true });
  });

  const send = (email = user.email) => app.inject({
    method: "POST", url: "/api/v1/auth/register/code", payload: { email },
  });
  const register = (verificationCode?: string, email = user.email, ip = "127.0.0.1") =>
    app.inject({
      method: "POST", url: "/api/v1/auth/register", remoteAddress: ip,
      payload: { ...user, email, verificationCode },
    });
  const countUsers = async () => (await db.query("SELECT id FROM users WHERE global_role = 'user'")).rowCount;

  it("rejects direct registration, cross-email use and replay, including concurrent submissions", async () => {
    expect((await register()).statusCode).toBe(400);
    const response = await send(" ALICE@example.com ");
    expect(response.json()).toEqual({ resendAfterSeconds: 60 });
    expect((await send()).statusCode).toBe(429);
    expect(codes).toHaveLength(1);
    const code = codes[0]!;
    expect((await register(code, "other@example.com")).statusCode).toBe(400);
    expect(await countUsers()).toBe(0);
    const results = await Promise.all([register(code), register(code)]);
    expect(results.filter(r => r.statusCode === 201)).toHaveLength(1);
    expect(results.find(r => r.statusCode === 201)?.headers["set-cookie"]).toBeTruthy();
    expect((await register(code, user.email, "127.0.0.2")).statusCode).toBe(409);
    expect((await db.query("SELECT id FROM users WHERE email = $1 AND email_verified_at IS NOT NULL", [user.email])).rowCount).toBe(1);
    expect((await db.query("SELECT id FROM registration_codes WHERE code_hash IS NOT NULL")).rowCount).toBe(0);
  });

  it("expires codes and replaces the previous code on resend", async () => {
    await send();
    const stored = await db.query<{ code_hash: string }>("SELECT code_hash FROM registration_codes");
    expect(stored.rows[0]?.code_hash).toMatch(/^\$argon2/);
    await db.query("UPDATE registration_codes SET requested_at = $1", [isoAfterSeconds(-61)]);
    expect((await send()).statusCode).toBe(200);
    expect((await register(codes[0])).statusCode).toBe(400);
    await db.query("UPDATE registration_codes SET expires_at = $1", [isoAfterSeconds(-1)]);
    expect((await register(codes[1])).statusCode).toBe(400);
    expect(await countUsers()).toBe(0);
  });

  it("enforces the attempt budget even when the caller changes IP", async () => {
    await send();
    const wrong = codes[0] === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) {
      expect((await register(wrong)).statusCode).toBe(400);
    }
    expect((await register(codes[0], user.email, "127.0.0.2")).statusCode).toBe(400);
    expect(await countUsers()).toBe(0);
  });

  it("limits the same email across IPs in a rolling hour", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await send()).statusCode).toBe(200);
      await db.query("UPDATE registration_codes SET requested_at = $1 WHERE requested_at > $2",
        [isoAfterSeconds(-600 + i), isoAfterSeconds(-60)]);
    }
    const denied = await app.inject({
      method: "POST", url: "/api/v1/auth/register/code", remoteAddress: "127.0.0.2",
      payload: { email: user.email.toUpperCase() },
    });
    expect(denied.statusCode).toBe(429);
    expect(codes).toHaveLength(5);
  });

  it("cannot reactivate an invalidated code when a delayed SMTP send completes", async () => {
    app.services.mailer.send = async (_to, _subject, body) => {
      codes.push(body.text!.match(/\b\d{6}\b/)![0]);
      await invalidateRegistrationCodes(db);
    };
    expect((await send()).statusCode).toBe(400);
    expect((await register(codes[0])).statusCode).toBe(400);
    expect((await send()).statusCode).toBe(429);
    expect(await countUsers()).toBe(0);
  });

  it("fails closed when delivery fails and does not disclose SMTP details", async () => {
    fail = true;
    const response = await send();
    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain("private SMTP error");
    expect((await register(codes[0])).statusCode).toBe(400);
    expect(await countUsers()).toBe(0);
  });

  it("respects registration and SMTP changes without restarting", async () => {
    await setUserRegistrationEnabled(db, false);
    expect((await send()).statusCode).toBe(403);
    expect((await register()).statusCode).toBe(403);
    await setUserRegistrationEnabled(db, true);
    expect((await send("admin@example.com")).statusCode).toBe(409);
    app.services.config.smtpUrl = undefined;
    expect((await send()).statusCode).toBe(409);
    expect(codes).toHaveLength(0);
    expect((await register()).statusCode).toBe(201);
    expect((await db.query("SELECT id FROM users WHERE email = $1 AND email_verified_at IS NULL", [user.email])).rowCount).toBe(1);
    app.services.config.smtpUrl = smtp;
    expect((await send("next@example.com")).statusCode).toBe(200);
  });
});
