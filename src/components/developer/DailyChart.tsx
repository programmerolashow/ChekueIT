/** Requests per day, with the same numbers as a table for screen readers. */
import { useState } from 'react';
import type { DevOverview } from '../../lib/developerApi';
import { Card, CardHeader, cx } from '../ui/primitives';

const fmt = (n: number) => n.toLocaleString('en-US');

export function DailyChart({ data, description }: { data: DevOverview['daily']; description: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.requests));
  const total = data.reduce((s, d) => s + d.requests, 0);
  const shown = hover !== null ? data[hover] : null;
  return (
    <Card>
      <CardHeader
        title="Requests per day"
        description={description}
        action={
          <span className="text-[13px] text-ink-muted tabular-nums">
            {shown ? `${shown.day}: ${fmt(shown.requests)} requests, ${fmt(shown.failed)} failed` : `${fmt(total)} total`}
          </span>
        }
      />
      <div className="mt-4 h-36 flex items-end gap-[2px]" onMouseLeave={() => setHover(null)} aria-hidden="true">
        {data.map((d, i) => (
          <div key={d.day} className="flex-1 h-full flex items-end cursor-default" onMouseEnter={() => setHover(i)}>
            <div
              className={cx('w-full rounded-t-[4px] transition-colors', hover === i ? 'bg-brand-hover' : 'bg-brand')}
              style={{ height: d.requests ? `${Math.max(4, (d.requests / max) * 100)}%` : '2px', opacity: d.requests ? 1 : 0.25 }}
            />
          </div>
        ))}
      </div>
      <div className="flex justify-between text-[11px] text-ink-faint mt-2" aria-hidden="true">
        <span>{data[0]?.day}</span>
        <span>{data[data.length - 1]?.day}</span>
      </div>
      <table className="sr-only">
        <caption>API requests per day</caption>
        <thead>
          <tr>
            <th>Day</th>
            <th>Requests</th>
            <th>Failed</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.day}>
              <td>{d.day}</td>
              <td>{d.requests}</td>
              <td>{d.failed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
