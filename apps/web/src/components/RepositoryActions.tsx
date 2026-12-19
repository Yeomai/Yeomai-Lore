"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { RepositoryRecord } from "@lore-portal/shared";
import { useI18n } from "../i18n/client";
import { localizeApiError } from "../i18n/messages";
import { clientApi } from "../lib/client-api";
import { DeleteRepositoryForm } from "./DeleteRepositoryForm";

export function RepositoryActions({ repository }: { repository: RepositoryRecord }) {
  const { messages } = useI18n();
  const m = messages.repository;
  const router = useRouter();
  const title = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<"rename" | "delete" | null>(null);
  const [slug, setSlug] = useState(repository.slug);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const name = `${repository.organizationSlug}/${repository.slug}`;

  function show(next: "rename" | "delete") {
    setOpen(false);
    setError("");
    setSlug(repository.slug);
    setAction(next);
    dialog.current?.showModal();
  }

  async function rename(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await clientApi(`/api/v1/repos/${repository.id}/rename`, {
        method: "POST",
        body: JSON.stringify({ slug }),
      });
      dialog.current?.close();
      router.refresh();
    } catch (cause) {
      setError(localizeApiError(cause, messages));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div className="repo-actions"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
            trigger.current?.focus();
          }
        }}
      >
        <button type="button" ref={trigger} className="repo-more"
          aria-label={`${m.actionsLabel} · ${name}`} aria-expanded={open}
          onClick={(event) => {
            event.currentTarget.focus();
            setOpen(!open);
          }}>
          <svg width="22" height="6" viewBox="0 0 22 6" fill="currentColor" aria-hidden="true">
            <circle cx="3" cy="3" r="2"/><circle cx="11" cy="3" r="2"/><circle cx="19" cy="3" r="2"/>
          </svg>
        </button>
        {open && (
          <div className="repo-action-list" onMouseDown={(event) => event.preventDefault()}>
            <button type="button" disabled={repository.status !== "active"}
              onClick={() => show("rename")}>{m.renameAction}</button>
            <button type="button" onClick={() => show("delete")}>{m.deleteAction}</button>
          </div>
        )}
      </div>
      <dialog ref={dialog} className="repo-dialog" aria-labelledby={title}
        onCancel={(event) => { if (pending) event.preventDefault(); }}
        onClose={() => { setAction(null); trigger.current?.focus(); }}>
        <div className="repo-dialog-content">
          <div className="repo-dialog-heading">
            <div>
              <h2 id={title}>{action === "rename" ? m.renameTitle : m.deleteTitle}</h2>
              {action === "delete" && <p className="muted">{name}</p>}
            </div>
            <button type="button" className="dialog-close" disabled={pending}
              aria-label={messages.common.close} onClick={() => dialog.current?.close()}>×</button>
          </div>
          {action === "rename" && (
            <form className="stack compact" onSubmit={rename}>
              <label>
                <input aria-label={messages.repositoryForm.slug} autoFocus required maxLength={63} autoComplete="off" spellCheck={false}
                  pattern="[a-z0-9][a-z0-9._\-]{0,62}" value={slug}
                  onChange={(event) => setSlug(event.target.value)} />
                <span className="field-hint">{messages.repositoryForm.slugHint}</span>
              </label>
              <p className="muted">{m.renameHint}</p>
              {error && <p role="alert" className="form-error">{error}</p>}
              <button className="button primary" disabled={pending || slug === repository.slug}>
                {pending ? m.renaming : m.renameAction}
              </button>
            </form>
          )}
          {action === "delete" && (
            <>
              <p className="muted">{m.deleteDescription}</p>
              <DeleteRepositoryForm basePath={`/api/v1/repos/${name}`} repositoryName={name} />
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
