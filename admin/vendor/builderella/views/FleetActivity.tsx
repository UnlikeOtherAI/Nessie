import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useEnvironments, useNow } from '../api/hooks';
import { useActivity, useLive } from '../api/live';
import type { EventRecord, FleetOverview, JobView, QueueView } from '../api/schemas';
import { JobLink, MachineLink, Platform } from '../components/bits';
import { CacheBadge } from '../components/OptimizationBits';
import { Icon } from '../components/icons';
import { MiniLoad } from '../components/LoadBar';
import { Callout, Empty, FlagSummary, Ident, Loading, StatusBadge } from '../components/ui';
import { machineCapacity } from '../lib/capacity';
import { describeEvent } from '../lib/eventText';
import { formatDuration, formatTimestamp, shortId } from '../lib/format';
import { aliveEnvironments, type AttemptRow, type Since } from '../lib/overview';
import { reservationSummaryText } from '../lib/reservations';
import { machineFlags, machineStatus, phaseStatus, queueLine } from '../lib/status';

/** Events listed before "show all". */
export const ACTIVITY_SHOWN = 12;
/** Queued jobs listed here; the rest are on the Queue page. */
export const QUEUE_SHOWN = 5;
// ---------------------------------------------------------------- machines

export function MachineList({ fleet }: { fleet: FleetOverview }) {
  const hasReservations = fleet.machines.some((m) => m.external_reservations.length > 0);
  const now = useNow(5000, hasReservations);
  if (fleet.machines.length === 0) {
    return (
      <Empty
        title="No machines yet"
        icon="machines"
        action={
          <Link to="/settings#add-machine" className="btn btn-primary btn-small">
            <Icon name="plus" size={14} /> Add your first machine
          </Link>
        }
      >
        Machines run the jobs. Create a pairing code in Settings, then run{' '}
        <code>bella worker enroll</code> on the machine.
      </Empty>
    );
  }
  return (
    <ul className="rows" aria-label="Machines">
      {fleet.machines.map((machine) => {
        const status = machineStatus(machine);
        const capacity = machineCapacity(machine);
        const count = machine.attempts.length;
        const flags = machineFlags(machine, status);
        const firstRes = machine.external_reservations[0];
        return (
          <li key={machine.id} className="row machine-row">
            <span className="row-main">
              <MachineLink id={machine.id} name={machine.name} />
              <span className="row-sub row-sub-flags">
                {firstRes ? (
                  <span className="text-warn" title={reservationSummaryText(firstRes, now)}>
                    {reservationSummaryText(firstRes, now)}
                    {machine.external_reservations.length > 1
                      ? ` (+${machine.external_reservations.length - 1})`
                      : ''}
                  </span>
                ) : flags.length > 0 ? (
                  <FlagSummary flags={flags} />
                ) : (
                  <Platform machine={machine} />
                )}
              </span>
            </span>
            <span className="row-status">
              <StatusBadge status={status} />
            </span>
            <MiniLoad cpu={capacity.cpu} memory={capacity.memory} />
            <span className="row-count" title={`${count} ${count === 1 ? 'job' : 'jobs'} on this machine`}>
              {count > 0 ? `${count} ${count === 1 ? 'job' : 'jobs'}` : <span className="muted">no jobs</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// --------------------------------------------------------------------- now

function Elapsed({ since, now }: { since: Since | null; now: number }) {
  if (!since) return <span className="muted">—</span>;
  return (
    <span title={`${since.sinceOffer ? 'Since it was offered' : 'Since'} ${formatTimestamp(since.at)}`}>
      {formatDuration(Math.max(now - since.at, 0))}
      {since.sinceOffer ? <span className="muted"> since offered</span> : null}
    </span>
  );
}

/** Running jobs listed here; the rest are on the Jobs page. */
export const NOW_SHOWN = 6;

export function NowList({ rows, jobs }: { rows: AttemptRow[]; jobs?: JobView[] }) {
  const now = useNow(1000);
  const jobById = useMemo(() => new Map((jobs ?? []).map((job) => [job.id, job])), [jobs]);
  if (rows.length === 0) {
    return (
      <Empty title="Nothing is running" icon="activity">
        Jobs appear here from the moment a machine takes them until their resources are released.
      </Empty>
    );
  }
  return (
    <>
    <ul className="rows" aria-label="Running and launching jobs">
      {rows.slice(0, NOW_SHOWN).map((row) => {
        const status = phaseStatus(row.attempt.phase);
        const shown = row.accepted ? { ...status, precise: 'Accepted by the machine, starting' } : status;
        const launching = status.key === 'launching';
        const job = jobById.get(row.attempt.job_id);
        return (
          <li key={row.attempt.attempt_id} className="row now-row">
            <span className="row-status">
              <StatusBadge status={shown} live />
            </span>
            <span className="row-main">
              <span className="chips">
                <JobLink id={row.attempt.job_id} recipe={row.attempt.recipe} />
                {job?.cache_status === 'uncached' ? <CacheBadge status={job.cache_status} compact /> : null}
              </span>
              <span className="row-sub">
                {row.attempt.project_name} on <MachineLink id={row.machineId} name={row.machineName} />
                {row.attempt.uncertain ? <span className="text-warn"> · out of contact</span> : null}
                {row.attempt.phase === 'quarantined' ? <span className="text-bad"> · stuck cleanup</span> : null}
              </span>
            </span>
            <span className="row-time">
              <Elapsed since={launching ? row.phaseSince : row.runningSince} now={now} />
            </span>
          </li>
        );
      })}
    </ul>
    {rows.length > NOW_SHOWN ? (
      <p className="card-foot">
        {rows.length - NOW_SHOWN} more. <Link to="/jobs?show=running">See all running jobs</Link>
      </p>
    ) : null}
    </>
  );
}

export function QueuePreview({ queue, readAt }: { queue: QueueView; readAt: number }) {
  useNow(1000);
  if (queue.entries.length === 0) {
    return (
      <Empty title="Nothing is waiting" icon="queue">
        Submitted jobs wait here until a machine has room for them.
      </Empty>
    );
  }
  // `waiting_ms` was true when the queue was read; it has grown since.
  const age = Math.max(Date.now() - readAt, 0);
  const shown = queue.entries.slice(0, QUEUE_SHOWN);
  return (
    <>
      <ol className="rows" aria-label="Next in the queue">
        {shown.map(({ job, position, waiting_ms }) => {
          const line = queueLine(job.queue_reason);
          return (
            <li key={job.id} className="row queue-row">
              <span className="row-position" aria-label={`Position ${position}`}>
                {position}
              </span>
              <span className="row-main">
                <JobLink id={job.id} recipe={job.recipe} />
                <span className={`row-sub reason-line tone-${line.tone}`} title={`${line.headline}. ${line.message}`}>
                  <span className="dot" aria-hidden="true" />
                  {line.headline}
                </span>
              </span>
              <span className="row-time">{formatDuration(waiting_ms + age)}</span>
            </li>
          );
        })}
      </ol>
      {queue.entries.length > shown.length ? (
        <p className="card-foot">
          {queue.entries.length - shown.length} more waiting. <Link to="/queue">Open the queue</Link>
        </p>
      ) : null}
    </>
  );
}

export function ServicesLine({ environments }: { environments: ReturnType<typeof useEnvironments> }) {
  const alive = environments.data ? aliveEnvironments(environments.data) : undefined;
  const ready = alive?.filter((environment) => environment.state === 'ready').length ?? 0;
  return (
    <Link to="/services" className="card services-line ov-services">
      <Icon name="services" />
      <span>
        <strong>Services</strong>{' '}
        <span className="muted">
          {alive === undefined
            ? environments.error
              ? 'could not be read'
              : 'loading…'
            : alive.length === 0
              ? 'none kept running'
              : `${alive.length} kept running, ${ready} ready`}
        </span>
      </span>
      <Icon name="chevronRight" size={16} />
    </Link>
  );
}

// ---------------------------------------------------------------- activity

interface Names {
  machine: (id: string) => string;
  recipe: (jobId: string) => string | undefined;
}

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

function Subject({ event, names }: { event: EventRecord; names: Names }) {
  if (event.job_id) return <JobLink id={event.job_id} recipe={names.recipe(event.job_id)} />;
  switch (event.entity) {
    case 'machine':
      return <Link to={`/machines/${event.entity_id}`}>{names.machine(event.entity_id)}</Link>;
    case 'environment':
      return (
        <Link to={`/services/${event.entity_id}`}>
          service <Ident value={event.entity_id} />
        </Link>
      );
    case 'reservation': {
      const machineId = (event.data as { machine_id?: unknown } | null | undefined)?.machine_id;
      if (typeof machineId === 'string' && machineId) {
        return <Link to={`/machines/${machineId}`}>{names.machine(machineId)}</Link>;
      }
      return (
        <span>
          reservation <Ident value={event.entity_id} />
        </span>
      );
    }
    default:
      return <span className="muted">{capitalized(event.entity)}</span>;
  }
}

export function ActivityFeed({
  fleet,
  jobs,
  queue,
}: {
  fleet: FleetOverview | undefined;
  jobs: JobView[] | undefined;
  queue: QueueView | undefined;
}) {
  const { events } = useActivity();
  const live = useLive();
  const [all, setAll] = useState(false);
  const shown = all ? events : events.slice(0, ACTIVITY_SHOWN);

  const machines = new Map((fleet?.machines ?? []).map((m) => [m.id, m.name]));
  const recipes = new Map<string, string>();
  for (const event of events) {
    const recipe = (event.data as { recipe?: unknown } | null | undefined)?.recipe;
    if (event.job_id && typeof recipe === 'string') recipes.set(event.job_id, recipe);
  }
  for (const job of jobs ?? []) recipes.set(job.id, job.recipe);
  for (const entry of queue?.entries ?? []) recipes.set(entry.job.id, entry.job.recipe);
  for (const machine of fleet?.machines ?? []) {
    for (const attempt of machine.attempts) recipes.set(attempt.job_id, attempt.recipe);
  }
  const names: Names = {
    machine: (id) => machines.get(id) ?? shortId(id),
    recipe: (id) => recipes.get(id),
  };

  const down = live.status !== 'open' && live.status !== 'connecting';
  return (
    <>
      {down ? (
        <Callout tone="warn" title="Live updates are not connected" role="alert">
          Nothing new appears here until they are back; the rest of the page refreshes on a timer.
          {live.detail ? ` ${live.detail}` : ''}
        </Callout>
      ) : null}
      {live.drift ? <p className="note note-warn">An event was not understood and is missing from this list.</p> : null}
      {events.length === 0 ? (
        live.status === 'connecting' ? (
          <Loading what="recent events" />
        ) : (
          <Empty title="No recent events" icon="activity">
            Jobs being placed, started, finished and cleaned up, and machines coming and going, appear here as
            they happen.
          </Empty>
        )
      ) : null}
      {/* Present before the first event, so additions are announced. */}
      <ol className="activity" aria-label="Recent events" aria-live="polite" aria-relevant="additions">
        {shown.map((event) => {
          const text = describeEvent(event, names);
          return (
            <li key={event.seq}>
              <time dateTime={new Date(event.at).toISOString()} title={formatTimestamp(event.at)}>
                {formatTimestamp(event.at).slice(11)}
              </time>
              <span className="activity-text">
                <Subject event={event} names={names} />
                <span className="activity-what">{text ?? <code>{event.kind}</code>}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {events.length > shown.length ? (
        <button type="button" className="btn btn-small" onClick={() => setAll(true)}>
          Show all {events.length} recent events
        </button>
      ) : null}
    </>
  );
}
