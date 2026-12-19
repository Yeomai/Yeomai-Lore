import { describe, expect, it } from "vitest";
import { parseNativeDiff } from "../src/lore/native-diff.ts";

const event = (patch: string) => JSON.stringify({
  tagName: "fileDiff", data: { path: "a", patch },
});
const complete = JSON.stringify({ tagName: "complete", data: { status: 0 } });

describe("Lore revision diff --file-diff", () => {
  it("counts hunk lines including content that resembles patch headers", () => {
    const patch = "--- a@1\n+++ a@2\n@@ -1 +1,2 @@\n---old\n+++new\n+second\n";
    expect(parseNativeDiff([event(patch), complete].join("\n"), "a")).toMatchObject({
      linesAdded: 2, linesDeleted: 1, text: patch,
    });
  });

  it("does not return incomplete or unrelated patches", () => {
    expect(parseNativeDiff(event("partial"), "a")).toBeNull();
    expect(parseNativeDiff(event("other") + "\n" + complete, "b")).toBeNull();
  });

  it("does not display binary data or oversized patches", () => {
    expect(parseNativeDiff(event("a\0b") + "\n" + complete, "a"))
      .toMatchObject({ binary: true, text: "" });
    expect(parseNativeDiff(event("x".repeat(4194305)) + "\n" + complete, "a"))
      .toMatchObject({ truncated: true, text: "" });
  });
});
