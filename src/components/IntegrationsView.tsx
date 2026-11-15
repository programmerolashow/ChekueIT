import { Check, Copy, KeyRound, Plus, Shield, Terminal } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  createDeveloperApiKey,
  fetchDeveloperApiKeys,
  revokeDeveloperApiKey,
  type ApiKeyDoc,
} from '../lib/storageService';
import type { ProviderHealthInfo, UserRole } from '../types/security';

export function IntegrationsView({
  uid,
  email,
  role,
  onSignIn,
}: {
  uid: string | null;
  email: string | null;
  role: UserRole;
  onSignIn: () => void;
}) {
  const [providers, setProviders] = useState<ProviderHealthInfo[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyDoc[]>([]);
  const [keyName, setKeyName] = useState('');
  const [newRawSecret, setNewRawSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/providers')
      .then((r) => r.json())
      .then((d: { providers?: ProviderHealthInfo[] }) => {
        if (d.providers) setProviders(d.providers);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!uid) return;
    fetchDeveloperApiKeys(uid, role)
      .then(setApiKeys)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to fetch API keys.'));
  }, [uid, role]);

  const handleCreateKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!uid || !email || !keyName.trim()) return;
    setError(null);
    setCreating(true);
    try {
      const { record, rawSecret } = await createDeveloperApiKey({
        ownerUid: uid,
        ownerEmail: email,
        name: keyName,
      });
      setApiKeys((prev) => [record, ...prev]);
      setNewRawSecret(rawSecret);
      setKeyName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate API key.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    const targetKey = apiKeys.find((k) => k.id === id);
    await revokeDeveloperApiKey(
      id,
      uid && email ? { uid, email, keyName: targetKey?.name } : undefined
    );
    setApiKeys((prev) => prev.map((k) => (k.id === id ? { ...k, status: 'revoked' } : k)));
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="space-y-6">
      {/* External Threat Intelligence Adapters */}
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-blue-700 dark:text-blue-400" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Threat Intelligence & AI Adapters</h2>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Real server-side adapter status. Optional commercial API keys are read strictly from server environment secrets and never exposed to browsers.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-1">
          {providers.map((p) => (
            <div key={p.id} className="p-4 border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-[#11192C] space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{p.name}</span>
                <span
                  className={`text-[11px] font-mono font-semibold uppercase ${
                    p.configured ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {p.configured ? 'Active' : 'Standby'}
                </span>
              </div>
              <div className="text-xs font-mono text-slate-600 dark:text-slate-400">{p.mode}</div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{p.description}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Developer REST API Keys */}
      <div className="bg-white dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-blue-700 dark:text-blue-400" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Developer API Keys</h3>
          </div>
          {!uid && (
            <button
              type="button"
              onClick={onSignIn}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 dark:bg-blue-700 rounded-md hover:bg-slate-800 dark:hover:bg-blue-600"
            >
              Sign In to Manage Keys
            </button>
          )}
        </div>

        {error && (
          <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded text-xs text-red-800 dark:text-red-300">{error}</div>
        )}

        {uid && (
          <form onSubmit={handleCreateKey} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              required
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder="Key Label (e.g., Admissions Portal Webhook)"
              className="flex-1 px-3 py-2 text-sm bg-white dark:bg-[#0F172A] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{creating ? 'Generating...' : 'Issue API Key'}</span>
            </button>
          </form>
        )}

        {newRawSecret && (
          <div className="p-4 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-md space-y-2">
            <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
              API Key Created — Copy now; the raw secret is never stored or shown again.
            </div>
            <div className="flex items-center justify-between gap-2 bg-white dark:bg-[#0F172A] border border-emerald-300 dark:border-emerald-700 rounded px-3 py-2">
              <code className="text-xs font-mono text-slate-900 dark:text-slate-100 break-all">{newRawSecret}</code>
              <button
                type="button"
                onClick={() => void handleCopy(newRawSecret)}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 dark:text-emerald-300 shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
        )}

        {uid && apiKeys.length > 0 && (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#11192C] border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                  <th className="py-2 px-3">Label</th>
                  <th className="py-2 px-3">Prefix</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3 text-right">Requests</th>
                  <th className="py-2 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {apiKeys.map((k) => (
                  <tr key={k.id}>
                    <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">{k.name}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-400">{k.keyPrefix}...</td>
                    <td className="py-2.5 px-3 font-mono uppercase font-semibold">
                      <span className={k.status === 'active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}>
                        {k.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{k.usageCount}</td>
                    <td className="py-2.5 px-3 text-right">
                      {k.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => void handleRevoke(k.id)}
                          className="text-xs font-medium text-red-700 dark:text-red-400 hover:underline"
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* API Contract Snippet */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
            <Terminal className="w-3.5 h-3.5" />
            <span>REST Endpoint Example (POST /api/v1/verify)</span>
          </div>
          <pre className="p-4 bg-slate-900 dark:bg-[#11192C] border border-slate-800 text-slate-100 rounded-md text-xs font-mono overflow-x-auto">
{`curl -X POST "${window.location.origin}/api/v1/verify" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: chk_live_YOUR_API_KEY" \\
  -d '{
    "url": "https://portal.example.edu/admission-check",
    "intendedPurpose": "University Admission Verification",
    "expectedDomain": "example.edu"
  }'`}
          </pre>
        </div>
      </div>
    </div>
  );
}
