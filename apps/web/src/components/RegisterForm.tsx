"use client";

import { useEffect, useRef, useState } from "react";
import { clientApi, withWebBasePath } from "../lib/client-api";
import { useI18n } from "../i18n/client";
import { formatMessage, localizeApiError } from "../i18n/messages";

export function RegisterForm({ requireCode }: { requireCode: boolean }) {
  const emailInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const { messages } = useI18n();
  const m = messages.register;

  useEffect(() => {
    if (!remaining) return;
    const timeout = setTimeout(() => setRemaining(remaining - 1), 1000);
    return () => clearTimeout(timeout);
  }, [remaining]);

  async function sendCode() {
    const field = emailInput.current;
    if (!field?.reportValidity() || sending || pending || remaining) return;
    setSending(true);
    setError("");
    setSent(false);
    try {
      const result = await clientApi<{ resendAfterSeconds: number }>(
        "/api/v1/auth/register/code",
        { method: "POST", body: JSON.stringify({ email: field.value }) },
      );
      setSent(true);
      setRemaining(result.resendAfterSeconds);
      if (codeInput.current) {
        codeInput.current.value = "";
        codeInput.current.focus();
      }
    } catch (cause) {
      setError(localizeApiError(cause, messages));
    } finally {
      setSending(false);
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || pending) return;
    setPending(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      await clientApi("/api/v1/auth/register", {
        method: "POST",
        body: JSON.stringify({
          username: form.get("username"),
          email: form.get("email"),
          password: form.get("password"),
          ...(requireCode ? { verificationCode: form.get("verificationCode") } : {}),
        }),
      });
      window.location.replace(withWebBasePath("/dashboard"));
    } catch (cause) {
      setError(localizeApiError(cause, messages));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label>
        {m.username}
        <input
          name="username"
          autoComplete="username"
          pattern="[a-z0-9][a-z0-9_-]{2,31}"
          minLength={3}
          maxLength={32}
          required
        />
      </label>
      <div className="registration-email">
        <label>
          {m.email}
          <input
            ref={emailInput}
            name="email"
            type="email"
            autoComplete="email"
            maxLength={254}
            required
            readOnly={sending || pending}
            onChange={() => {
              setSent(false);
              setRemaining(0);
              setError("");
              if (codeInput.current) codeInput.current.value = "";
            }}
          />
        </label>
        {requireCode && (
          <button
            type="button"
            className="button"
            disabled={pending || sending || remaining > 0}
            onClick={sendCode}
          >
            {sending ? m.sendingCode : remaining
              ? formatMessage(m.resendIn, { seconds: remaining })
              : sent ? m.resendCode : m.sendCode}
          </button>
        )}
      </div>
      {requireCode && (
        <label>
          {m.code}
          <input
            ref={codeInput}
            name="verificationCode"
            type="text"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            required
          />
          <small role="status">{sent ? m.codeSent : m.codeHint}</small>
        </label>
      )}
      <label>
        {m.password}
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={6}
          maxLength={256}
          required
        />
        <small>{m.passwordHint}</small>
      </label>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <button className="button primary" disabled={pending || sending}>
        {pending ? m.creating : m.submit}
      </button>
    </form>
  );
}
