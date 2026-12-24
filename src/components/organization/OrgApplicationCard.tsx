import { useEffect, useState } from 'react';
import { APPLICATION_STATUS, OPEN, type MyApplications } from '../../shared/orgApplication';
import { orgApplicationApi } from '../../lib/orgApplicationApi';
import { sectionHref } from '../../lib/router';
import { ArrowRight, Building2 } from '../ui/icons';
import { Badge, Button } from '../ui/primitives';

const open = () => {
  window.location.hash = sectionHref('settings', 'organization');
};

/** Invites a personal account to apply, or shows where its application stands. */
export function OrgApplicationCard() {
  const [data, setData] = useState<MyApplications | null>(null);
  useEffect(() => {
    let alive = true;
    // The invitation still works if this fails; the application page shows any error.
    orgApplicationApi.mine().then((d) => alive && setData(d)).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const latest = data?.applications[0];
  const current = latest && (OPEN.includes(latest.status) || latest.status === 'rejected') ? latest : null;
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-4">
      <span className="size-10 rounded-full bg-brand-soft text-brand flex items-center justify-center shrink-0">
        <Building2 weight="bold" className="size-5" />
      </span>
      {current ? (
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
            Organization account application <Badge tone={APPLICATION_STATUS[current.status].tone}>{APPLICATION_STATUS[current.status].label}</Badge>
          </p>
          <p className="text-[13px] text-ink-muted mt-1 leading-5">{APPLICATION_STATUS[current.status].text} {APPLICATION_STATUS[current.status].next}</p>
        </div>
      ) : (
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">Want to use ChekueIT for your organization?</p>
          <p className="text-[13px] text-ink-muted mt-1 leading-5">
            Upgrade your account to access organisation-level verification tools, document management, issuer verification and other business capabilities.
          </p>
        </div>
      )}
      <Button variant={current ? 'secondary' : 'primary'} size="sm" iconRight={ArrowRight} onClick={open} className="shrink-0">
        {current ? (current.status === 'draft' ? 'Continue' : 'View application') : 'Apply for Organization Account'}
      </Button>
    </div>
  );
}
