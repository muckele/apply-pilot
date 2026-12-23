"use client";

import { useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";

import { ButtonLink } from "@/components/ui";

type BrowserToken = {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

function formatDate(value: string | null) {
  if (!value) return "Never";
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

// The extension signs itself in from the Apply Pilot session, so there is nothing to make or paste here.
export function BrowserCaptureSettings({ initialTokens }: { initialTokens: BrowserToken[] }) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function revokeToken(id: string) {
    if (!window.confirm("Revoke this browser? If Apply Pilot is still signed in there, the extension connects again the next time it is used.")) return;

    setPending(id);
    setMessage(null);
    const response = await fetch(`/api/browser-capture/tokens/${id}`, { method: "DELETE" });
    const json = (await response.json().catch(() => null)) as { error?: string } | null;
    setPending(null);

    if (!response.ok) {
      setMessage(json?.error ?? "This browser could not be revoked.");
      return;
    }

    setMessage("Browser revoked.");
    router.refresh();
  }

  return (
    <div className="space-y-5 p-5">
      <div className="space-y-3 text-sm leading-6 text-slate-700">
        <p>
          Add the extension to Chrome and stay signed in to Apply Pilot. It connects by itself, for 8 hours at a time.
          To stop a browser for good, sign out of Apply Pilot there, then revoke it here.
        </p>
        <ButtonLink href="/extension" variant="secondary">Get the extension</ButtonLink>
      </div>

      {message ? <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-700">{message}</p> : null}

      <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
        {initialTokens.length ? (
          initialTokens.map((token) => {
            const inactive = Boolean(token.revokedAt) || Boolean(token.expiresAt && new Date(token.expiresAt) <= new Date());
            return (
              <div key={token.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-slate-950">{token.name}</p>
                    <span className={`rounded-md px-2 py-1 text-xs font-semibold ${inactive ? "bg-slate-100 text-slate-600" : "bg-emerald-50 text-emerald-700"}`}>
                      {inactive ? "Inactive" : "Active"}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-xs text-slate-500">{token.tokenPrefix}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Last used {formatDate(token.lastUsedAt)} - Expires {formatDate(token.expiresAt)}
                  </p>
                </div>
                {!inactive ? (
                  <button
                    type="button"
                    onClick={() => revokeToken(token.id)}
                    disabled={pending === token.id}
                    className="inline-flex items-center justify-center rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    {pending === token.id ? <Loader2 className="mr-2 animate-spin" size={15} /> : <Trash2 className="mr-2" size={15} />}
                    Revoke
                  </button>
                ) : null}
              </div>
            );
          })
        ) : (
          <div className="p-6 text-center text-sm text-slate-600">No browser is connected yet.</div>
        )}
      </div>
    </div>
  );
}
