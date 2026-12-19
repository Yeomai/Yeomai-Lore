import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { newId } from "@lore-portal/shared";
import { buildApp } from "../src/app.ts";
import { SessionService } from "../src/auth/session.ts";
import { loadConfig } from "../src/config.ts";
import { createDatabase } from "../src/db/index.ts";
import { migrate } from "../src/db/migrate.ts";
import { seedInitialAdmin } from "../src/db/seed.ts";

describe("branch operations", () => {
  it("creates, archives, and restores branches through Lore", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "lore-branch-routes-"));
    const db = createDatabase(path.join(directory, "portal.sqlite"));
    const config = loadConfig({
      NODE_ENV: "test",
      APP_PUBLIC_URL: "http://localhost:3000",
      API_INTERNAL_URL: "http://localhost:4000",
    });
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      await migrate(db);
      await seedInitialAdmin(db, config);
      const admin = await db.query<{ id: string }>(
        `SELECT id FROM users WHERE lower(username) = 'admin'`,
      );
      const adminId = admin.rows[0]!.id;
      const repositoryId = newId();
      const defaultBranchId = newId();
      await db.query(
        `INSERT INTO repositories
           (id, organization_id, owner_user_id, slug, lore_name,
            default_branch_id, default_branch_name, created_by, status)
         VALUES ($1, NULL, $2, 'graph-test', 'admin/graph-test',
                 $3, 'main', $2, 'active')`,
        [repositoryId, adminId, defaultBranchId],
      );
      const branchId = newId();
      const calls: string[] = [];
      const lore = {
        createBranch: async (input: { name: string; baseBranchId: string }) => {
          calls.push(`create:${input.baseBranchId}:${input.name}`);
          return {
            id: branchId,
            name: input.name,
            creator: adminId,
            latest: "1".repeat(64),
            deleted: false,
            parentBranchId: input.baseBranchId,
            parentRevision: null,
          };
        },
        archiveBranch: async () => {
          calls.push("archive");
          return {
            id: branchId,
            name: "feature/graph",
            creator: adminId,
            latest: "1".repeat(64),
            deleted: true,
            parentBranchId: defaultBranchId,
            parentRevision: null,
          };
        },
        restoreBranch: async () => {
          calls.push("restore");
          return {
            id: branchId,
            name: "feature/graph",
            creator: adminId,
            latest: "1".repeat(64),
            deleted: false,
            parentBranchId: defaultBranchId,
            parentRevision: null,
          };
        },
      };
      const session = new SessionService(db, config);
      const browserSession = await session.create(adminId);
      app = await buildApp({
        config,
        db,
        lore,
        session,
        tokens: { signRepositoryToken: async () => "repository-token" },
        oauth: {},
        mailer: { send: async () => {} },
        logger: false,
      } as never);
      const headers = {
        cookie: `lore_portal_session=${browserSession.token}`,
      };
      const base = "/api/v1/repos/admin/graph-test/branches";

      const created = await app.inject({
        method: "POST",
        url: base,
        headers,
        payload: {
          name: "feature/graph",
          baseBranchId: defaultBranchId,
        },
      });
      expect(created.statusCode).toBe(200);
      expect(created.json().branch).toMatchObject({
        id: branchId,
        name: "feature/graph",
        deleted: false,
      });

      const defaultArchive = await app.inject({
        method: "DELETE",
        url: `${base}/${defaultBranchId}`,
        headers,
      });
      expect(defaultArchive.statusCode).toBe(400);

      const archived = await app.inject({
        method: "DELETE",
        url: `${base}/${branchId}`,
        headers,
      });
      expect(archived.statusCode).toBe(200);
      expect(archived.json().branch.deleted).toBe(true);

      const restored = await app.inject({
        method: "POST",
        url: `${base}/${branchId}/restore`,
        headers,
      });
      expect(restored.statusCode).toBe(200);
      expect(restored.json().branch.deleted).toBe(false);
      expect(calls).toEqual([
        `create:${defaultBranchId}:feature/graph`,
        "archive",
        "restore",
      ]);
    } finally {
      await app?.close();
      await db.end();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
