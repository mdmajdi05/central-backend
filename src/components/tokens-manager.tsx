"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  KeyRound,
  Copy,
  Check,
  Loader2,
  Trash2,
  AlertTriangle,
} from "lucide-react";
import { formatDate } from "@/lib/utils";
import type { TokenSummary } from "@/server/tokens";

export function TokensManager({ initial }: { initial: TokenSummary[] }) {
  const router = useRouter();
  const [tokens, setTokens] = useState<TokenSummary[]>(initial);
  const [name, setName] = useState("");
  const [rateLimitPerMin, setRateLimitPerMin] = useState("120");
  const [expiresAt, setExpiresAt] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newRawToken, setNewRawToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [renderedAt] = useState(() => Date.now());

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setNewRawToken(null);

    try {
      const res = await fetch("/api/admin/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          rateLimitPerMin: Number(rateLimitPerMin) || 120,
          expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? "Failed to create token.");
        return;
      }

      setTokens((prev) => [body.data as TokenSummary, ...prev]);
      setNewRawToken(body.rawToken as string);
      setName("");
      setExpiresAt("");
      setCopied(false);
      router.refresh();
    } catch {
      setError("Network error while creating token.");
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async () => {
    if (!newRawToken) return;
    await navigator.clipboard.writeText(newRawToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRevoke = async (token: TokenSummary) => {
    const ok = window.confirm(
      `Revoke token "${token.name}" (${token.prefix}...)? Any client using it will immediately receive 401.`
    );
    if (!ok) return;

    setRevokingId(token.id);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/tokens/${encodeURIComponent(token.id)}`,
        { method: "DELETE" }
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message ?? "Failed to revoke token.");
        return;
      }
      setTokens((prev) =>
        prev.map((t) => (t.id === token.id ? (body.data as TokenSummary) : t))
      );
      router.refresh();
    } catch {
      setError("Network error while revoking token.");
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">API Tokens</h1>
        <p className="text-sm text-slate-500">
          Create read-only Bearer tokens for external applications accessing{" "}
          <code className="rounded bg-slate-100 px-1 text-xs">/api/v1/*</code>.
        </p>
      </div>

      {newRawToken && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            Copy this token now — it will never be shown again.
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 overflow-x-auto rounded-lg border border-amber-200 bg-white px-3 py-2 font-mono text-xs text-slate-900">
              {newRawToken}
            </code>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="rounded-xl border border-slate-200 bg-white p-6"
      >
        <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-900">
          <KeyRound className="h-4 w-4 text-slate-500" />
          Create New Token
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="token-name" className="mb-1 block text-sm font-medium text-slate-700">
              Name
            </label>
            <input
              id="token-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Production Storefront"
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="token-limit" className="mb-1 block text-sm font-medium text-slate-700">
              Rate Limit / Min
            </label>
            <input
              id="token-limit"
              type="number"
              min={1}
              max={10000}
              value={rateLimitPerMin}
              onChange={(e) => setRateLimitPerMin(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="token-expires" className="mb-1 block text-sm font-medium text-slate-700">
              Expiry Date (optional)
            </label>
            <input
              id="token-expires"
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={creating || !name.trim()}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {creating && <Loader2 className="h-4 w-4 animate-spin" />}
            Create Token
          </button>
        </div>
      </form>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {tokens.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500">
            No API tokens created yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Name</th>
                  <th className="px-5 py-3">Prefix</th>
                  <th className="px-5 py-3 text-right">Limit/Min</th>
                  <th className="px-5 py-3">Last Used</th>
                  <th className="px-5 py-3">Expires</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {tokens.map((t) => {
                  const isRevoked = Boolean(t.revokedAt);
                  const isExpired =
                    t.expiresAt !== null &&
                    new Date(t.expiresAt).getTime() <= renderedAt;
                  return (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3 font-medium text-slate-900">
                        {t.name}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-slate-600">
                        {t.prefix}…
                      </td>
                      <td className="px-5 py-3 text-right text-slate-600">
                        {t.rateLimitPerMin}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-xs text-slate-600">
                        {formatDate(t.lastUsedAt)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-xs text-slate-600">
                        {t.expiresAt ? formatDate(t.expiresAt) : "Never"}
                      </td>
                      <td className="px-5 py-3">
                        {isRevoked ? (
                          <span className="inline-flex rounded-md bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-600/20">
                            Revoked
                          </span>
                        ) : isExpired ? (
                          <span className="inline-flex rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20">
                            Expired
                          </span>
                        ) : (
                          <span className="inline-flex rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">
                        {!isRevoked && (
                          <button
                            type="button"
                            onClick={() => handleRevoke(t)}
                            disabled={revokingId === t.id}
                            className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-900 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
