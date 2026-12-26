import { useRef, useState, type FormEvent } from 'react';
import { connectionType, readWifiCode, securityApi } from '../../lib/securityApi';
import { PLACES, PORTAL_REQUESTS, SIMILAR_NAMES, WIFI_SECURITY, YES_NO, type SecurityAssessment, type WifiInput } from '../../shared/networkSecurity';
import { AlertTriangle, QrCode, Wifi } from '../ui/icons';
import { Button, Card, CardHeader, Field, Input, Notice, Select } from '../ui/primitives';

const EMPTY: WifiInput = {
  ssid: '', place: 'restaurant', security: 'unknown', nameConfirmed: 'unsure', officialName: '', similarNames: 'unsure',
  portalRequests: [], portalUrl: '', certificateWarning: 'unsure', connectedNow: false, connectionType: '',
};

export function WifiCheck({ onDone }: { onDone: (a: SecurityAssessment) => void }) {
  const [f, setF] = useState<WifiInput>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const set = <K extends keyof WifiInput>(k: K, v: WifiInput[K]) => setF((cur) => ({ ...cur, [k]: v }));
  const select = <K extends 'place' | 'security' | 'nameConfirmed' | 'similarNames' | 'certificateWarning'>(k: K, options: ReadonlyArray<readonly [WifiInput[K], string]>) => (
    <Select id={`wifi-${k}`} value={f[k]} onChange={(e) => set(k, e.target.value as WifiInput[K])}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </Select>
  );
  const isPublic = f.place !== 'home' && f.place !== 'work';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await securityApi.wifi({ ...f, connectionType: connectionType() }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The check could not be completed.');
    } finally {
      setBusy(false);
    }
  };
  const readCode = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setNote(null);
    try {
      const code = await readWifiCode(file);
      setF((cur) => ({ ...cur, ...code }));
      setNote('Name and protection filled in from the code. The password stayed on this device.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That picture could not be read.');
    } finally {
      if (picker.current) picker.current.value = '';
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-6 items-start">
      <Card>
        <form onSubmit={submit} className="space-y-5">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Where is it?" htmlFor="wifi-place">{select('place', PLACES)}</Field>
            <Field label="Network name" htmlFor="wifi-ssid" optional hint="Exactly as your device shows it.">
              <Input id="wifi-ssid" value={f.ssid} maxLength={64} autoComplete="off" onChange={(e) => set('ssid', e.target.value)} />
            </Field>
            <Field label="Protection" htmlFor="wifi-security" hint="Tap the network’s details in your Wi-Fi settings to see it.">{select('security', WIFI_SECURITY)}</Field>
            <Field label="Do you see another network with a similar name?" htmlFor="wifi-similarNames">{select('similarNames', SIMILAR_NAMES)}</Field>
          </div>
          <div>
            <input ref={picker} type="file" accept="image/*" className="hidden" aria-label="Picture of a Wi-Fi QR code" onChange={(e) => void readCode(e.target.files?.[0])} />
            <Button size="sm" icon={QrCode} onClick={() => picker.current?.click()}>Fill in from a Wi-Fi QR code</Button>
            {note && <p role="status" className="text-xs text-ink-muted mt-2">{note}</p>}
          </div>

          {isPublic && (
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Did staff or a sign give you this name?" htmlFor="wifi-nameConfirmed">{select('nameConfirmed', YES_NO)}</Field>
              <Field label="The name they gave" htmlFor="wifi-official" optional hint="We compare it with the one on your device.">
                <Input id="wifi-official" value={f.officialName} maxLength={64} autoComplete="off" onChange={(e) => set('officialName', e.target.value)} />
              </Field>
            </div>
          )}

          <fieldset>
            <legend className="text-[13px] font-medium text-ink">If a sign-in page opened, what did it ask for?</legend>
            <div className="mt-2 grid sm:grid-cols-2 gap-x-4">
              {PORTAL_REQUESTS.map(([v, l]) => (
                <label key={v} className="flex items-center gap-2.5 min-h-11 sm:min-h-9 text-[13px] text-ink cursor-pointer">
                  <input type="checkbox" className="size-4 accent-brand shrink-0" checked={f.portalRequests.includes(v)}
                    onChange={(e) => set('portalRequests', e.target.checked ? [...f.portalRequests, v] : f.portalRequests.filter((x) => x !== v))} />
                  {l}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Address of the sign-in page" htmlFor="wifi-portal" optional hint="We save only what the check found, not the full address.">
              <Input id="wifi-portal" inputMode="url" autoComplete="off" placeholder="https://…" value={f.portalUrl} onChange={(e) => set('portalUrl', e.target.value)} />
            </Field>
            <Field label="Did you see a certificate or “not secure” warning?" htmlFor="wifi-certificateWarning">{select('certificateWarning', YES_NO)}</Field>
          </div>
          <label className="flex items-center gap-2.5 min-h-11 sm:min-h-9 text-[13px] text-ink cursor-pointer">
            <input type="checkbox" className="size-4 accent-brand shrink-0" checked={f.connectedNow} onChange={(e) => set('connectedNow', e.target.checked)} />
            I’m connected to this network now
          </label>
          {error && <Notice tone="critical" icon={AlertTriangle}>{error}</Notice>}
          <Button type="submit" variant="primary" block icon={Wifi} loading={busy}>{busy ? 'Checking…' : 'Check this network'}</Button>
        </form>
      </Card>
      <Card>
        <CardHeader title="How this works" />
        <div className="mt-2 space-y-3 text-[13px] text-ink-muted leading-5">
          <p>A website cannot read your Wi-Fi name, its protection or other devices. You tell us what you see, and we work out the risk.</p>
          <p>Never type a Wi-Fi password here. This check does not need it.</p>
          <p>“Not sure” is fine. It shows as missing information, not as a problem.</p>
        </div>
      </Card>
    </div>
  );
}
