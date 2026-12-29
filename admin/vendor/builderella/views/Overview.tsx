import type { UseQueryResult } from '@tanstack/react-query';
import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useEnvironments, useFleet, useJobs, useNow, useQueue } from '../api/hooks';
import { useActivity } from '../api/live';
import type { FleetOverview, JobView, QueueView } from '../api/schemas';
import { Icon, type IconName } from '../components/icons';
import { FleetReservationsCard } from '../components/FleetReservationsCard';
import { Card, ErrorPanel, Loadable, PageHeader } from '../components/ui';
import { formatDuration } from '../lib/format';
import { attemptRows, attentionItems, failuresSince, longestWait } from '../lib/overview';
import { isOnline, machineStatus, queueLine } from '../lib/status';
import { MachineList, NowList, QueuePreview, ServicesLine, ActivityFeed } from './FleetActivity';

// The landing page: is everything OK, what is running where, what waits,
// and what just happened. It only reads, and each part fails on its own.


/** The most the API returns in one list. */
const ACTIVE_LIMIT = 1000;
/** Recently changed jobs read to count failures. */
const RECENT_LIMIT = 200;
const HOUR = 3_600_000;

export function OverviewView() {
  const fleet = useFleet();
  const active = useJobs({ active: true, limit: ACTIVE_LIMIT });
  const recent = useJobs({ limit: RECENT_LIMIT });
  const queue = useQueue();
  const environments = useEnvironments();

  const attention = useMemo(() => attentionItems(fleet.data, queue.data), [fleet.data, queue.data]);

  return (
    <div className="overview">
      <PageHeader title="Overview" description="Your build fleet at a glance: machines, what runs, what waits." />
      <Attention items={attention} />
      <Headlines fleet={fleet} queue={queue} recent={recent} active={active} />
      {fleet.data ? <FleetReservationsCard fleet={fleet.data} interactive={false} showEmpty={false} /> : null}

      <div className="grid-2 overview-grid">
        <div className="stack-gap">
          <Card
            className="ov-machines"
            title="Machines"
            actions={
              <Link to="/machines" className="card-link">
                All machines <Icon name="chevronRight" size={14} />
              </Link>
            }
            flush
          >
            <Loadable query={fleet} what="the machines" lines={6}>
              {(data) => <MachineList fleet={data} />}
            </Loadable>
          </Card>
          <ServicesLine environments={environments} />
          <Card className="ov-activity" title="Recent activity" description="What the controller recorded, newest first.">
            <ActivityFeed fleet={fleet.data} jobs={active.data} queue={queue.data} />
          </Card>
        </div>

        <div className="stack-gap">
          <Card
            className="ov-running"
            title="Running now"
            actions={
              <Link to="/jobs?show=running" className="card-link">
                All running <Icon name="chevronRight" size={14} />
              </Link>
            }
            flush
          >
            <Loadable query={fleet} what="running jobs" lines={4}>
              {(data) => <RunningCardBody fleet={data} active={active} />}
            </Loadable>
          </Card>

          <Card
            className="ov-queue"
            title="Next in the queue"
            actions={
              <Link to="/queue" className="card-link">
                Full queue <Icon name="chevronRight" size={14} />
              </Link>
            }
            flush
          >
            <Loadable query={queue} what="the queue" lines={3}>
              {(data) => <QueuePreview queue={data} readAt={queue.dataUpdatedAt} />}
            </Loadable>
          </Card>
        </div>
      </div>
    </div>
  );
}

function RunningCardBody({
  fleet,
  active,
}: {
  fleet: FleetOverview;
  active: UseQueryResult<JobView[]>;
}) {
  const { phases } = useActivity();
  const rows = useMemo(() => attemptRows(fleet, active.data, phases), [fleet, active.data, phases]);
  return (
    <>
      {active.error ? (
        <ErrorPanel
          error={active.error}
          onRetry={() => void active.refetch()}
          context="The job list could not be read, so times may be missing."
        />
      ) : null}
      <NowList rows={[...rows.launching, ...rows.running]} jobs={active.data} />
    </>
  );
}

// --------------------------------------------------------------- attention

function Attention({ items }: { items: ReturnType<typeof attentionItems> }) {
  if (items.length === 0) return null;
  const shown = items.slice(0, 4);
  return (
    <section className="attention" aria-labelledby="attention-title">
      <h2 id="attention-title" className="attention-title">
        <Icon name="alert" /> Needs attention
      </h2>
      <ul>
        {shown.map((item) => (
          <li key={item.key} className={`attention-item tone-${item.tone}`}>
            <span className="dot" aria-hidden="true" />
            <span className="attention-text">{item.text}</span>
            <Link to={item.to} className="attention-link">
              Open<span className="sr-only">: {item.text}</span>
            </Link>
          </li>
        ))}
      </ul>
      {items.length > shown.length ? (
        <p className="attention-more">
          {items.length - shown.length} more: see <Link to="/machines">Machines</Link> and{' '}
          <Link to="/queue">Queue</Link>.
        </p>
      ) : null}
    </section>
  );
}

// --------------------------------------------------------------- headlines

function Tile({
  label,
  icon,
  to,
  query,
  value,
  detail,
  tone,
}: {
  label: string;
  icon: IconName;
  to: string;
  /** The query the number comes from. */
  query: UseQueryResult<unknown>;
  value: ReactNode;
  detail?: ReactNode;
  tone?: 'bad' | 'warn';
}) {
  const unknown = query.data === undefined;
  const failed = unknown && query.error !== null;
  return (
    <Link to={to} className={`tile${tone ? ` tile-${tone}` : ''}`}>
      <span className="tile-label">
        <Icon name={icon} size={16} /> {label}
      </span>
      <span className="tile-value">
        {unknown ? (
          failed ? (
            <span className="muted">unknown</span>
          ) : (
            <span className="skeleton-line skeleton-short" aria-label="loading" />
          )
        ) : (
          value
        )}
      </span>
      <span className="tile-detail">{unknown ? ' ' : (detail ?? ' ')}</span>
    </Link>
  );
}

function Headlines({
  fleet,
  queue,
  recent,
  active,
}: {
  fleet: UseQueryResult<FleetOverview>;
  queue: UseQueryResult<QueueView>;
  recent: UseQueryResult<JobView[]>;
  active: UseQueryResult<JobView[]>;
}) {
  const { phases } = useActivity();
  const rows = useMemo(
    () => (fleet.data ? attemptRows(fleet.data, active.data, phases) : undefined),
    [fleet.data, active.data, phases],
  );
  const now = useNow(5000);
  const machines = fleet.data?.machines ?? [];
  const statuses = machines.map(machineStatus).filter((status) => status.key !== 'retired');
  const online = statuses.filter(isOnline).length;
  const stale = statuses.filter((s) => s.key === 'stale').length;
  const offline = statuses.filter((s) => s.key === 'offline').length;
  const extReserved = machines.filter((m) => m.external_reservations.length > 0).length;
  const down = [
    stale ? `${stale} stale` : '',
    offline ? `${offline} offline` : '',
    extReserved ? `${extReserved} externally reserved` : '',
  ]
    .filter(Boolean)
    .join(', ');

  const stuck = (queue.data?.entries ?? []).filter((e) => queueLine(e.job.queue_reason).stuck).length;
  const longest = queue.data ? longestWait(queue.data) : undefined;
  const age = Math.max(Date.now() - queue.dataUpdatedAt, 0);
  const failures = recent.data ? failuresSince(recent.data, now - HOUR, RECENT_LIMIT) : undefined;
  const cacheStats = useMemo(() => {
    const tracked = (recent.data ?? []).filter((job) => job.cache_status !== null && job.cache_status !== undefined);
    const uncached = tracked.filter((job) => job.cache_status === 'uncached').length;
    const cached = tracked.length - uncached;
    const percent = tracked.length > 0 ? Math.round((cached / tracked.length) * 100) : null;
    return { total: tracked.length, cached, uncached, percent };
  }, [recent.data]);

  return (
    <dl className="tiles" aria-label="Fleet in numbers">
      <div>
        <dt className="sr-only">Machines online</dt>
        <dd>
          <Tile
            label="Machines online"
            icon="machines"
            to="/machines"
            query={fleet}
            value={
              <>
                {online} <span className="tile-of">of {statuses.length}</span>
              </>
            }
            detail={down || 'all in contact'}
            tone={offline > 0 ? 'bad' : stale > 0 ? 'warn' : undefined}
          />
        </dd>
      </div>
      <div>
        <dt className="sr-only">Running</dt>
        <dd>
          <Tile
            label="Running"
            icon="activity"
            to="/jobs?show=running"
            query={fleet}
            value={rows ? rows.running.length : null}
            detail={rows && rows.launching.length > 0 ? `${rows.launching.length} launching` : 'none launching'}
          />
        </dd>
      </div>
      <div>
        <dt className="sr-only">Queued</dt>
        <dd>
          <Tile
            label="Queued"
            icon="queue"
            to="/queue"
            query={queue}
            value={queue.data?.entries.length}
            detail={stuck > 0 ? `${stuck} can't run` : 'all can run'}
            tone={stuck > 0 ? 'bad' : undefined}
          />
        </dd>
      </div>
      <div>
        <dt className="sr-only">Waiting longest</dt>
        <dd>
          <Tile
            label="Waiting longest"
            icon="clock"
            to={longest ? `/jobs/${longest.job.id}` : '/queue'}
            query={queue}
            value={longest ? formatDuration(longest.waiting_ms + age) : '—'}
            detail={longest ? `${longest.job.recipe}, ${longest.job.project_name}` : 'nothing waits'}
          />
        </dd>
      </div>
      <div>
        <dt className="sr-only">Failed in the last hour</dt>
        <dd>
          <Tile
            label="Failed, last hour"
            icon="alert"
            to="/jobs?show=failed"
            query={recent}
            value={failures ? `${failures.count}${failures.atLeast ? '+' : ''}` : null}
            detail={failures && failures.count > 0 ? 'open the list' : 'no failures'}
            tone={failures && failures.count > 0 ? 'bad' : undefined}
          />
        </dd>
      </div>
      <div>
        <dt className="sr-only">Cache coverage</dt>
        <dd>
          <Tile
            label="Cache coverage"
            icon="box"
            to="/jobs?show=optimize"
            query={recent}
            value={cacheStats.percent !== null ? `${cacheStats.percent}%` : '—'}
            detail={
              cacheStats.total === 0
                ? 'no cache data'
                : cacheStats.uncached > 0
                  ? `${cacheStats.uncached} uncached`
                  : `all ${cacheStats.total} cached`
            }
            tone={cacheStats.uncached > 0 ? 'warn' : undefined}
          />
        </dd>
      </div>
    </dl>
  );
}
