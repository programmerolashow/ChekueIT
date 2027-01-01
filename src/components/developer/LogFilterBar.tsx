/** Key, endpoint and date filters, shared by Usage and the request log. Days are in UTC. */
import { developerApi, type ApiEnvironment, type LogFilters } from '../../lib/developerApi';
import { useLoad } from '../organization/shared';
import { Button, DateInput, Field, Select } from '../ui/primitives';

export const NO_FILTERS: LogFilters = { key: '', endpoint: '', from: '', to: '' };

export function LogFilterBar({ env, value, endpoints, onChange }: { env: ApiEnvironment; value: LogFilters; endpoints: string[]; onChange: (f: LogFilters) => void }) {
  const { data } = useLoad(() => developerApi.keys(), []);
  const keys = (data?.keys ?? []).filter((k) => k.environment === env);
  const set = (part: Partial<LogFilters>) => onChange({ ...value, ...part });
  const listed = value.endpoint && !endpoints.includes(value.endpoint) ? [...endpoints, value.endpoint] : endpoints;
  const used = Object.values(value).some(Boolean);
  return (
    <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
      <Field label="API key" htmlFor="log-key">
        <Select id="log-key" value={value.key} onChange={(e) => set({ key: e.target.value })}>
          <option value="">All keys</option>
          {keys.map((k) => <option key={k.id} value={k.id}>{k.name} ({k.keyPrefix}…)</option>)}
        </Select>
      </Field>
      <Field label="Endpoint" htmlFor="log-endpoint">
        <Select id="log-endpoint" value={value.endpoint} onChange={(e) => set({ endpoint: e.target.value })}>
          <option value="">All endpoints</option>
          {listed.map((x) => <option key={x} value={x}>{x}</option>)}
        </Select>
      </Field>
      <Field label="From (UTC)" htmlFor="log-from">
        <DateInput id="log-from" value={value.from} max={value.to || undefined} onChange={(e) => set({ from: e.target.value })} />
      </Field>
      <Field label="To (UTC)" htmlFor="log-to">
        <DateInput id="log-to" value={value.to} min={value.from || undefined} onChange={(e) => set({ to: e.target.value })} />
      </Field>
      {used && <div className="col-span-full"><Button size="sm" variant="ghost" onClick={() => onChange(NO_FILTERS)}>Clear filters</Button></div>}
    </div>
  );
}
