import { useState } from 'react';
import { orgApi, type Org } from '../../lib/orgApi';
import { ScrollText } from '../ui/icons';
import { span } from '../../lib/planText';
import { Card, CardHeader, EmptyState } from '../ui/primitives';
import { ActivityList, LoadGate, Pager, useLoad } from './shared';

export function ActivityTab({ org }: { org: Org }) {
  const [page, setPage] = useState(0);
  const { data, error, reload } = useLoad(() => orgApi.activity(org.id, page), [org.id, page]);
  if (!data) return <LoadGate error={error} onRetry={reload} />;
  return (
    <Card>
      <CardHeader title="Activity" description={data.shownDays ? `Changes made by your team in the last ${span(data.shownDays)}, newest first. Older entries are kept, and a larger plan shows more.` : 'Changes made by your team, newest first.'} />
      {data.items.length === 0 ? <EmptyState icon={ScrollText} title="No activity yet" /> : <ActivityList items={data.items} />}
      <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
    </Card>
  );
}
