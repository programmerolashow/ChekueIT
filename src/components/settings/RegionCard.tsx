import { useState } from 'react';
import { saveRegion, type UserProfileDoc } from '../../lib/storageService';
import { useCountries, ZoneChoice } from '../onboarding/fields';
import { AlertCircle, CheckCircle2 } from '../ui/icons';
import { Card, CardHeader, Field, Notice, Select } from '../ui/primitives';

type Change = { country?: string; timezone?: string | null };

/** Country and time zone: two separate choices, saved as soon as they are picked. */
export function RegionCard({ profile, onSaved }: { profile: UserProfileDoc; onSaved: (change: { country: string | null; timezone: string | null }) => void }) {
  const countries = useCountries();
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<'saved' | 'failed' | null>(null);
  const save = async (change: Change) => {
    setBusy(true);
    setState(null);
    try {
      const { country, timezone } = await saveRegion(change);
      onSaved({ country, timezone });
      setState('saved');
    } catch {
      setState('failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-4">
      <CardHeader title="Country and time zone" description="Used to show dates, times, numbers and local phone numbers, and the currency of plan prices. It does not limit what you can use, and a plan you already pay for keeps its currency and price." />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Country" htmlFor="region-country">
          <Select id="region-country" value={profile.country ?? ''} disabled={busy} onChange={(e) => e.target.value && void save({ country: e.target.value })}>
            {!profile.country && <option value="">Choose…</option>}
            {countries.map((o) => (
              <option key={o.value} value={o.value} translate="no">{o.label}</option>
            ))}
          </Select>
        </Field>
        <ZoneChoice id="region-zone" value={profile.timezone ?? ''} disabled={busy} onChange={(v) => void save({ timezone: v || null })} />
      </div>
      <div aria-live="polite">
        {state === 'saved' && <Notice tone="low" icon={CheckCircle2}>Your country and time zone are saved.</Notice>}
        {state === 'failed' && <Notice tone="critical" icon={AlertCircle}>Your change could not be saved. Check your connection and try again.</Notice>}
      </div>
    </Card>
  );
}
