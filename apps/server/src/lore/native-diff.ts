import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AppConfig } from "../config.ts";
import type { LoreClient, TextDiff } from "./types.ts";

const run = promisify(execFile);
const maxPatchBytes = 4 * 1024 * 1024;
const empty = {
  binary: false, truncated: false, hasConflicts: false,
  linesAdded: 0, linesDeleted: 0, text: "",
};

export function parseNativeDiff(output: string, file: string): TextDiff | null {
  let patch: string | undefined;
  let complete = false;
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (event.tagName === "complete") complete = event.data.status === 0;
    if (event.tagName === "fileDiff" && event.data.path === file) {
      patch = event.data.patch;
    }
  }
  if (!complete || typeof patch !== "string") return null;
  if (patch.includes("\0")) return { ...empty, binary: true };
  if (Buffer.byteLength(patch) > maxPatchBytes) return { ...empty, truncated: true };
  let linesAdded = 0;
  let linesDeleted = 0;
  let inHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@")) inHunk = true;
    if (!inHunk) continue;
    if (line.startsWith("+")) linesAdded++;
    if (line.startsWith("-")) linesDeleted++;
  }
  return { ...empty, text: patch, linesAdded, linesDeleted };
}

let active = 0;

// 0.16 exposes patches in the CLI, but ThinClient.ContentDiff is unimplemented.
// Use a private bare instance and the request's scoped token, never a user's checkout.
export async function nativeDiff(
  config: AppConfig,
  input: Parameters<LoreClient["getTextDiff"]>[0],
): Promise<TextDiff | null> {
  if (!input.from || active >= 4) return null;
  active++;
  let directory: string | undefined;
  try {
    directory = await mkdtemp(path.join(tmpdir(), "lore-diff-"));
    const options = {
      env: {
        ...process.env,
        HOME: directory,
        USERPROFILE: directory,
        LORE_IDENTITY_TOKEN: input.token,
        LORE_ACCESS_TOKEN: input.token,
      },
      timeout: 15_000,
      maxBuffer: 2 * maxPatchBytes,
    };
    const repo = path.join(directory, "repo");
    const url = config.loreInternalUrl + "/" + input.repositoryId.replaceAll("-", "");
    await run(config.loreCliPath, ["--local", "clone", "--bare", url, repo],
      { ...options, cwd: directory });
    const { stdout } = await run(config.loreCliPath, [
      "--local", "revision", "diff", input.from, "--target", input.to,
      "--path=" + input.path, "--file-diff", "--json",
    ], { ...options, cwd: repo });
    return parseNativeDiff(stdout, input.path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      return { ...empty, truncated: true };
    }
    // Fall back to authenticated blob reads on unsupported CLI versions or timeouts.
    return null;
  } finally {
    active--;
    if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
