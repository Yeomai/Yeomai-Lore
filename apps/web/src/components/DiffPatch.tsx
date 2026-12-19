"use client";

import { useMemo, useState } from "react";

const pageSize = 500;

export function DiffPatch({ text, more }: { text: string; more: string }) {
  const [limit, setLimit] = useState(pageSize);
  const lines = useMemo(() => {
    const normalized = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
    return normalized.split("\n");
  }, [text]);
  const firstHunk = lines.findIndex((line) => line.startsWith("@@"));
  return (
    <>
      <pre className="diff-text">
        {lines.slice(0, limit).map((line, i) => {
          const style = line.startsWith("@@") ? "diff-hunk"
            : i <= firstHunk ? undefined
            : line.startsWith("+") ? "diff-add"
            : line.startsWith("-") ? "diff-del"
            : undefined;
          return <span key={i} className={style}>{line || "\u00a0"}</span>;
        })}
      </pre>
      {limit < lines.length && (
        <button type="button" className="button small" onClick={() => setLimit(limit + pageSize)}>
          {more} ({limit} / {lines.length})
        </button>
      )}
    </>
  );
}
