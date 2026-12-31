"use client";

import { useState, type FormEvent } from "react";
import { action, field } from "./ui";

/** Asks for the access code, or a view code. */
export default function Unlock({ what, wrong, onCode }: { what: string; wrong: boolean; onCode: (code: string) => Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await onCode(text.trim());
    setBusy(false);
  };
  return (
    <form onSubmit={submit} className="mt-6 border-t border-line pt-5">
      <label htmlFor="code" className="text-sm text-subtle">
        {what}
      </label>
      <p className="mt-1 text-sm text-faint">If someone shared their flights with you, enter the code they gave you. If this is your site, enter the access code you made up when you set it up (not your FlightAware key). You only do this once per device.</p>
      <div className="mt-3 flex gap-2">
        <input id="code" placeholder="Code" type="password" autoComplete="current-password" value={text} onChange={(e) => setText(e.target.value)} className={field} />
        <button disabled={busy || !text.trim()} className={action}>
          Unlock
        </button>
      </div>
      {wrong && (
        <p role="alert" className="mt-2 text-sm text-bad">
          That code isn&apos;t right.
        </p>
      )}
    </form>
  );
}
