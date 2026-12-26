/** Client for Network & device security (/api/data/security). */
import { parseWifi } from '../server/qrPayload';
import type { DeviceInput, SecurityAssessment, SecurityOverview, SecuritySummary, WifiInput } from '../shared/networkSecurity';
import { getAuthToken } from './auth';
import { extractQrFromImageFile } from './clientMedia';

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const token = await getAuthToken();
  if (!token) throw new Error('Sign in to continue.');
  const res = await fetch(`/api/data/security${path}`, {
    method,
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (HTTP ${res.status}).`);
  return data;
}

export const securityApi = {
  overview: async () => (await call<{ overview: SecurityOverview }>('/overview')).overview,
  list: async () => (await call<{ assessments: SecuritySummary[] }>('/assessments')).assessments,
  get: async (id: string) => (await call<{ assessment: SecurityAssessment }>(`/assessments/${encodeURIComponent(id)}`)).assessment,
  remove: (id: string) => call<{ ok: true }>(`/assessments/${encodeURIComponent(id)}`, 'DELETE'),
  wifi: async (input: WifiInput) => (await call<{ assessment: SecurityAssessment }>('/wifi', 'POST', input)).assessment,
  device: async (input: DeviceInput) => (await call<{ assessment: SecurityAssessment }>('/device', 'POST', input)).assessment,
};

/** What the browser knows about the connection. Only some Android browsers report a type. */
export const connectionType = () => (navigator as { connection?: { type?: string } }).connection?.type ?? '';

/** Reads a Wi-Fi join code from a photo, on this device. The password is dropped here and never sent. */
export async function readWifiCode(file: File): Promise<Pick<WifiInput, 'ssid' | 'security'>> {
  const { payloads, previewUrl } = await extractQrFromImageFile(file);
  if (previewUrl.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
  const code = payloads.find((p) => /^wifi:/i.test(p));
  if (!code) throw new Error('No Wi-Fi code was found in that picture.');
  const w = parseWifi(code);
  const type = (w.T ?? '').toUpperCase();
  // "WPA" in a join code also covers WPA2 and WPA3, so the exact type stays unknown.
  return { ssid: w.S ?? '', security: type === 'WEP' ? 'wep' : !type || type === 'NOPASS' ? 'open' : 'protected' };
}
