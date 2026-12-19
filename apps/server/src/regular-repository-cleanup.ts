import { AppError } from "@lore-portal/shared";
import { audit } from "./auth/audit.ts";
import { issueRepositoryToken } from "./auth/repository-auth.ts";
import type { TokenService } from "./auth/token-service.ts";
import { deleteAccountRecords, findUserById } from "./auth/users.ts";
import type { RepositoryImportService } from "./imports/service.ts";
import { withTransaction, type Database, type QueryExecutor } from "./db/index.ts";
import type { LoreClient } from "./lore/types.ts";
import {
  readQuotaSettings,
  REGULAR_USER_REPOSITORY_LAST_CLEANUP_AT,
} from "./quota-settings.ts";
import { findRepositoryById } from "./repositories.ts";
import { setSystemSetting } from "./settings.ts";

const CHECK_INTERVAL_MS = 60_000;

interface CleanupLogger {
  info(context: Record<string, unknown>, message: string): void;
  error(context: Record<string, unknown>, message: string): void;
}

export interface RegularRepositoryCleanupResult {
  deleted: number;
  failed: number;
  accountsDeleted: number;
  accountsDeferred: number;
}

async function cleanupEnabled(db: QueryExecutor): Promise<boolean> {
  const settings = await readQuotaSettings(db);
  return settings.enabled && settings.cleanupHours > 0;
}

// Keep shared ownership and unfinished work intact. Recheck under the write
// lock because repository deletion invokes Lore outside the SQLite transaction.
async function canRemoveAccount(db: QueryExecutor, id: string): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM users
      WHERE id = $1 AND global_role = 'user' AND status = 'active'
        AND NOT EXISTS (SELECT 1 FROM organizations WHERE created_by = $1)
        AND NOT EXISTS (SELECT 1 FROM organization_members WHERE user_id = $1 AND role = 'owner')
        AND NOT EXISTS (
          SELECT 1 FROM repositories WHERE (owner_user_id = $1 OR created_by = $1)
            AND (status <> 'deleted' OR organization_id IS NOT NULL OR owner_user_id <> $1)
        )
        AND NOT EXISTS (
          SELECT 1 FROM repository_imports
           WHERE (actor_user_id = $1 OR target_owner_user_id = $1)
             AND status IN ('queued', 'running')
        )`,
    [id],
  );
  return result.rows.length > 0;
}

export async function runRegularRepositoryCleanup(
  db: Database,
  lore: LoreClient,
  tokens: TokenService,
  imports: Pick<RepositoryImportService, "remove">,
): Promise<RegularRepositoryCleanupResult> {
  const accounts = await db.query<{ id: string }>(
    "SELECT id FROM users WHERE global_role = 'user' AND status = 'active'",
  );
  const failedOwners = new Set<string>();
  const repositories = await db.query<{
    id: string;
    owner_user_id: string;
  }>(
    `SELECT r.id, r.owner_user_id
       FROM repositories r
       JOIN users u ON u.id = r.owner_user_id
      WHERE u.global_role = 'user'
        AND u.status = 'active'
        AND r.organization_id IS NULL
        AND r.owner_user_id IS NOT NULL
        AND r.status = 'active'
        AND NOT EXISTS (
          SELECT 1
            FROM repository_imports ri
           WHERE ri.target_repository_id = r.id
             AND ri.status IN ('queued', 'running')
        )
      ORDER BY r.created_at, r.id`,
  );
  let deleted = 0;
  let failed = 0;
  for (const row of repositories.rows) {
    if (!(await cleanupEnabled(db))) break;
    const user = await findUserById(db, row.owner_user_id);
    const repository = await findRepositoryById(db, row.id);
    if (!user || user.globalRole !== "user" || !repository ||
        repository.ownerUserId !== user.id || repository.status !== "active") {
      failedOwners.add(row.owner_user_id);
      failed += 1;
      continue;
    }
    try {
      const token = await issueRepositoryToken(
        db,
        tokens,
        user,
        repository,
      );
      try {
        await lore.deleteRepository(repository.id, token);
      } catch (error) {
        if (!(error instanceof AppError && error.code === "not_found")) {
          throw error;
        }
      }
      await db.query(`DELETE FROM repositories WHERE id = $1`, [
        repository.id,
      ]);
      await audit(db, {
        actorUserId: user.id,
        action: "repository.auto_cleaned",
        targetType: "repository",
        targetId: repository.id,
        metadata: { name: repository.name },
      });
      deleted += 1;
    } catch {
      failedOwners.add(row.owner_user_id);
      failed += 1;
    }
  }

  let accountsDeleted = 0;
  let accountsDeferred = 0;
  for (const { id } of accounts.rows) {
    if (!(await cleanupEnabled(db))) break;
    try {
      if (failedOwners.has(id) || !(await canRemoveAccount(db, id))) {
        accountsDeferred++;
        continue;
      }
      const user = await findUserById(db, id);
      if (!user || user.globalRole !== "user") continue;
      const jobs = await db.query<{ id: string }>(
        `SELECT id FROM repository_imports WHERE actor_user_id = $1
           AND (status = 'succeeded' OR
                (status IN ('failed', 'cancelled') AND target_repository_id IS NULL))`,
        [id],
      );
      for (const job of jobs.rows) await imports.remove(job.id, user);
      const removed = await withTransaction(db, async (client) => {
        if (!(await cleanupEnabled(client)) || !(await canRemoveAccount(client, id))) return false;
        await client.query(
          "DELETE FROM repositories WHERE owner_user_id = $1 AND organization_id IS NULL AND status = 'deleted'",
          [id],
        );
        await deleteAccountRecords(client, id);
        await audit(client, {
          action: "auth.account_auto_cleaned",
          targetType: "user",
          targetId: id,
        });
        return true;
      });
      if (removed) accountsDeleted++;
      else accountsDeferred++;
    } catch {
      failed++;
    }
  }
  return { deleted, failed, accountsDeleted, accountsDeferred };
}

export function startRegularRepositoryCleanup(
  db: Database,
  lore: LoreClient,
  tokens: TokenService,
  logger: CleanupLogger,
  imports: Pick<RepositoryImportService, "remove">,
): { stop(): Promise<void> } {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let inFlight: Promise<void> | undefined;

  const ensureLastCleanup = async (): Promise<Date> => {
    const row = await db.query<{ value: string }>(
      `SELECT value FROM system_settings WHERE key = $1`,
      [REGULAR_USER_REPOSITORY_LAST_CLEANUP_AT],
    );
    const parsed = new Date(row.rows[0]?.value ?? "");
    if (!Number.isNaN(parsed.getTime())) return parsed;
    const now = new Date();
    await setSystemSetting(
      db,
      REGULAR_USER_REPOSITORY_LAST_CLEANUP_AT,
      now.toISOString(),
    );
    return now;
  };

  const tick = async () => {
    const settings = await readQuotaSettings(db);
    if (!settings.enabled || settings.cleanupHours <= 0) return;
    const last = await ensureLastCleanup();
    const dueAt =
      last.getTime() + settings.cleanupHours * 60 * 60 * 1000;
    if (Date.now() < dueAt) return;
    const result = await runRegularRepositoryCleanup(db, lore, tokens, imports);
    await setSystemSetting(
      db,
      REGULAR_USER_REPOSITORY_LAST_CLEANUP_AT,
      new Date().toISOString(),
    );
    logger.info(
      { cleanup: result },
      "Regular user repository cleanup complete",
    );
  };

  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      inFlight = tick()
        .catch((error) => {
          logger.error(
            { err: error },
            "Regular user repository cleanup failed",
          );
        })
        .finally(() => {
          inFlight = undefined;
          schedule();
        });
    }, CHECK_INTERVAL_MS);
    timer.unref();
  };

  void ensureLastCleanup().catch((error) => {
    logger.error(
      { err: error },
      "Failed to initialize regular user cleanup schedule",
    );
  });
  schedule();

  return {
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      await inFlight;
    },
  };
}
