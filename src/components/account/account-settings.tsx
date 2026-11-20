"use client";

import { useState, type FormEvent } from "react";
import { changePasswordAction, deleteAccountAction, renameAction } from "@/app/(app)/account/actions";
import { TextField } from "@/components/auth/text-field";
import { ALERT, DANGER, PRIMARY, SECONDARY } from "@/components/styles";
import { Card } from "@/components/ui";
import { DELETE_WORD, NAME_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/rules";
import { failedMessage } from "@/lib/failure";

type Status = { tone: "ok" | "error"; message: string } | null;

function StatusLine({ status }: { status: Status }) {
  if (!status) return null;
  return status.tone === "ok" ? (
    <p role="status" className="text-[15px] font-semibold text-done">
      {status.message}
    </p>
  ) : (
    <p role="alert" className={ALERT}>
      {status.message}
    </p>
  );
}

// Runs a server action and turns a thrown error into a plain message
async function run(action: () => Promise<{ ok: true } | { ok: false; message: string }>): Promise<Status> {
  try {
    const result = await action();
    return result.ok ? null : { tone: "error", message: result.message };
  } catch {
    return { tone: "error", message: failedMessage() };
  }
}

export function AccountSettings({ name, email }: { name: string; email: string }) {
  return (
    <div className="flex flex-col gap-6">
      <NameCard name={name} email={email} />
      <PasswordCard email={email} />
      <DeleteCard />
    </div>
  );
}

function NameCard({ name: saved, email }: { name: string; email: string }) {
  const [name, setName] = useState(saved);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const trimmed = name.trim();
  const problem = !trimmed ? "Enter your name." : trimmed.length > NAME_MAX_LENGTH ? `Use ${NAME_MAX_LENGTH} characters or fewer.` : null;
  const [tried, setTried] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    setStatus(null);
    if (problem) return;
    setPending(true);
    const failed = await run(() => renameAction(trimmed));
    setPending(false);
    setStatus(failed ?? { tone: "ok", message: "Your name is saved." });
  }

  return (
    <Card title="Your name" icon="users" id="account-name">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <TextField
          id="account-name-field"
          label="Name"
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={tried ? problem : null}
        />
        <p className="text-[15px] text-muted">
          You log in with <span className="font-semibold text-ink">{email}</span>.
        </p>
        <StatusLine status={status} />
        <button type="submit" disabled={pending || trimmed === saved} className={`${PRIMARY} w-fit`}>
          {pending ? "Saving…" : "Save name"}
        </button>
      </form>
    </Card>
  );
}

function PasswordCard({ email }: { email: string }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [show, setShow] = useState(false);
  const [tried, setTried] = useState(false);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const problems = {
    current: current ? null : "Enter your current password.",
    next:
      next.length < PASSWORD_MIN_LENGTH
        ? `Use at least ${PASSWORD_MIN_LENGTH} characters.`
        : next.length > PASSWORD_MAX_LENGTH
          ? `Use ${PASSWORD_MAX_LENGTH} characters or fewer.`
          : null,
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    setStatus(null);
    const first = (["current", "next"] as const).find((field) => problems[field]);
    if (first) {
      document.getElementById(`account-password-${first}`)?.focus();
      return;
    }
    setPending(true);
    const failed = await run(() => changePasswordAction({ currentPassword: current, newPassword: next }));
    setPending(false);
    if (failed) {
      setStatus(failed);
      return;
    }
    setCurrent("");
    setNext("");
    setTried(false);
    setStatus({ tone: "ok", message: "Your password is changed. Any other devices you were logged in on are now logged out." });
  }

  const toggle = (
    <button type="button" onClick={() => setShow((shown) => !shown)} aria-label={show ? "Hide passwords" : "Show passwords"} className={`${SECONDARY} min-w-18`}>
      {show ? "Hide" : "Show"}
    </button>
  );

  return (
    <Card title="Password" icon="lock" id="account-password">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {/* Lets password managers match the new password to this account */}
        <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
        <TextField
          id="account-password-current"
          label="Current password"
          type={show ? "text" : "password"}
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          error={tried ? problems.current : null}
          addon={toggle}
        />
        <TextField
          id="account-password-next"
          label="New password"
          type={show ? "text" : "password"}
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          error={tried ? problems.next : null}
          hint={`At least ${PASSWORD_MIN_LENGTH} characters. You’ll stay logged in here; other devices will be logged out.`}
        />
        <StatusLine status={status} />
        <button type="submit" disabled={pending} className={`${PRIMARY} w-fit`}>
          {pending ? "Changing…" : "Change password"}
        </button>
      </form>
    </Card>
  );
}

function DeleteCard() {
  const [confirm, setConfirm] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const problems = {
    confirm: confirm.trim() === DELETE_WORD ? null : `Type ${DELETE_WORD} in capital letters.`,
    password: password ? null : "Enter your password.",
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    setStatus(null);
    const first = (["confirm", "password"] as const).find((field) => problems[field]);
    if (first) {
      document.getElementById(`account-delete-${first}`)?.focus();
      return;
    }
    setPending(true);
    const failed = await run(() => deleteAccountAction({ confirm, password }));
    if (failed) {
      setStatus(failed);
      setPending(false);
      return;
    }
    // Full page load so no kept screen still shows the deleted account
    window.location.replace("/login");
  }

  return (
    <Card title="Delete your account" icon="trash" tone="warn" id="account-delete">
      <p className="text-[15px]">
        This deletes your account and everything in it: your business, plan, documents, photos, brand files, products and orders. It can’t be undone.
        Download anything you want to keep first.
      </p>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <TextField
          id="account-delete-confirm"
          label={`Type ${DELETE_WORD} to confirm`}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={tried ? problems.confirm : null}
        />
        <TextField
          id="account-delete-password"
          label="Your password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={tried ? problems.password : null}
        />
        <StatusLine status={status} />
        <button type="submit" disabled={pending} className={`${DANGER} w-fit`}>
          {pending ? "Deleting…" : "Delete my account"}
        </button>
      </form>
    </Card>
  );
}
