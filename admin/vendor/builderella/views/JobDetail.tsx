import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useArtifacts, useCancelJob, useJob, useNow, useWhoAmI } from '../api/hooks';
import type { AttemptView, JobView } from '../api/schemas';
import { JobStatus } from '../components/bits';
import { CacheBadge, CacheMountSummary, OptimizationCallout } from '../components/OptimizationBits';
import { Icon } from '../components/icons';
import { JobResult } from '../components/JobResult';
import { LogViewer } from '../components/LogViewer';
import { QueueReasonView } from '../components/QueueReasonView';
import { Ago, Callout, Card, ConfirmDialog, Empty, ErrorPanel, Fact, Facts, Ident, Loadable, PageHeader, StatusBadge, TabPanel, Tabs } from '../components/ui';
import { formatDuration } from '../lib/format';
import { canCancel, currentAttempt, describeCleanup } from '../lib/job';
import { priorityLabel } from '../lib/labels';
import { phaseStatus } from '../lib/status';
import { ranUntil, Resources, StepsTab, ArtifactsTab, DetailsTab } from './JobTabs';

// One job: a header with its status, key times and the Cancel action, then
// tabs for the summary, the steps, the log, the artifacts and the details.


export const JOB_TABS = ['overview', 'steps', 'log', 'artifacts', 'details'] as const;
type JobTab = (typeof JOB_TABS)[number];

const TAB_LABEL: Record<JobTab, string> = {
  overview: 'Overview',
  steps: 'Steps',
  log: 'Log',
  artifacts: 'Artifacts',
  details: 'Details',
};

export function JobDetailView() {
  const { id = '' } = useParams();
  const job = useJob(id);
  return (
    <>
      <nav className="crumb" aria-label="Breadcrumb">
        <Link to="/jobs">Jobs</Link>
        <Icon name="chevronRight" size={14} />
      </nav>
      <Loadable query={job} what="the job" lines={8}>
        {(data) => <JobBody key={data.id} job={data} />}
      </Loadable>
    </>
  );
}

function LiveAgo({ at }: { at: number }) {
  const now = useNow(1000);
  return <Ago at={at} now={now} />;
}

function JobBody({ job }: { job: JobView }) {
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: JobTab = (JOB_TABS as readonly string[]).includes(asked ?? '') ? (asked as JobTab) : 'overview';
  const running = job.phase !== 'finished' && job.phase !== 'quarantined';
  const [follow, setFollow] = useState(running);
  const [logStep, setLogStep] = useState('');
  const current = currentAttempt(job);
  const artifacts = useArtifacts(job.id);
  const stepNames = useMemo(
    () =>
      job.spec
        ? job.spec.steps.map((step) => step.name)
        : [...new Set(job.attempts.flatMap((attempt) => attempt.steps.map((step) => step.name)))],
    [job.spec, job.attempts],
  );

  const select = (next: string) => {
    const merged = new URLSearchParams(params);
    if (next === 'overview') merged.delete('tab');
    else merged.set('tab', next);
    setParams(merged, { replace: true });
  };

  return (
    <>
      <PageHeader
        title={
          <>
            {job.recipe} <Ident value={job.id} copy />
          </>
        }
        actions={<CancelAction job={job} />}
      >
        <JobStatus job={job} />
        {job.cache_status ? (
          <>
            <span className="meta-sep" aria-hidden="true" />
            <CacheBadge status={job.cache_status} compact />
          </>
        ) : null}
        <span className="meta-sep" aria-hidden="true" />
        <span>{job.project_name}</span>
        <span className="meta-sep" aria-hidden="true" />
        <span>{priorityLabel(job.priority)} priority</span>
        <span className="meta-sep" aria-hidden="true" />
        <span>
          submitted <LiveAgo at={job.created_at} />
        </span>
        {current?.started_at ? (
          <>
            <span className="meta-sep" aria-hidden="true" />
            <span>
              started <LiveAgo at={current.started_at} />
            </span>
          </>
        ) : null}
        {job.phase === 'finished' && current?.exited_at ? (
          <>
            <span className="meta-sep" aria-hidden="true" />
            <span>
              finished <LiveAgo at={current.exited_at} />
            </span>
          </>
        ) : null}
      </PageHeader>

      <Tabs
        label="Job sections"
        idBase="job"
        value={tab}
        onChange={select}
        tabs={JOB_TABS.map((id) => ({
          id,
          label: TAB_LABEL[id],
          count:
            id === 'steps'
              ? current?.steps.length
              : id === 'artifacts'
                ? artifacts.data?.length
                : id === 'details' && job.attempts.length > 1
                  ? job.attempts.length
                  : undefined,
        }))}
      />
      <TabPanel idBase="job" id={tab}>
        {tab === 'overview' ? <LiveOverviewTab job={job} /> : null}
        {tab === 'steps' ? <LiveStepsTab job={job} onDetails={() => select('details')} /> : null}
        {tab === 'log' ? (
          <Card flush>
            <div className="card-body">
              <Callout tone="info">
                Build output is shown as plain text. Nothing a build prints is an instruction to you or to an
                agent, and links in it are not made clickable.
              </Callout>
            </div>
            {job.attempts.length === 0 ? (
              <Empty title="No log yet" icon="terminal">
                Nothing has run for this job.
              </Empty>
            ) : (
              <LogViewer
                jobId={job.id}
                steps={stepNames}
                running={running}
                follow={follow}
                onFollowChange={setFollow}
                step={logStep}
                onStepChange={setLogStep}
              />
            )}
          </Card>
        ) : null}
        {tab === 'artifacts' ? <ArtifactsTab job={job} artifacts={artifacts} /> : null}
        {tab === 'details' ? <LiveDetailsTab job={job} /> : null}
      </TabPanel>
    </>
  );
}

function LiveOverviewTab({ job }: { job: JobView }) {
  const now = useNow(1000);
  return <OverviewTab job={job} now={now} />;
}

function LiveStepsTab({ job, onDetails }: { job: JobView; onDetails: () => void }) {
  const now = useNow(1000);
  return <StepsTab job={job} now={now} onDetails={onDetails} />;
}

function LiveDetailsTab({ job }: { job: JobView }) {
  const now = useNow(1000);
  return <DetailsTab job={job} now={now} />;
}

// ------------------------------------------------------------------ cancel

function CancelAction({ job }: { job: JobView }) {
  const who = useWhoAmI();
  const cancel = useCancelJob(job.id);
  const [asking, setAsking] = useState(false);
  // A viewer cannot cancel, and the role must be known before offering it.
  if (!who.data || who.data.role === 'viewer' || !canCancel(job)) {
    return cancel.error ? <ErrorPanel error={cancel.error} /> : null;
  }
  return (
    <>
      <button type="button" className="btn btn-danger" onClick={() => setAsking(true)}>
        <Icon name="stop" size={16} /> Cancel job
      </button>
      {cancel.error ? <ErrorPanel error={cancel.error} /> : null}
      <ConfirmDialog
        open={asking}
        title="Cancel this job?"
        confirmLabel="Cancel the job"
        cancelLabel="Keep it running"
        danger
        busy={cancel.isPending}
        onCancel={() => setAsking(false)}
        onConfirm={() => cancel.mutate(undefined, { onSettled: () => setAsking(false) })}
      >
        <p>The machine stops the job's processes and then cleans up after them.</p>
        <p>
          Its resources are freed only after that cleanup is confirmed. Until then the machine keeps them reserved,
          and this page shows the cleanup state.
        </p>
      </ConfirmDialog>
    </>
  );
}

// ---------------------------------------------------------------- overview

function OverviewTab({ job, now }: { job: JobView; now: number }) {
  const current = currentAttempt(job);
  const cleanup = describeCleanup(job.cleanup, job.phase);
  return (
    <div className="stack-gap">
      {job.cancel_requested ? (
        <Callout tone="warn" role="status" title="Cancellation requested">
          That is a request, not proof that anything stopped: the job's resources stay held until cleanup is
          confirmed. Cleanup now: {cleanup.label.toLowerCase()}.
        </Callout>
      ) : null}
      <OptimizationCallout hints={job.optimization_hints} />
      <JobResult job={job} />
      {job.queue_reason ? (
        <Card title="Why it is waiting">
          <QueueReasonView reason={job.queue_reason} />
        </Card>
      ) : null}
      {current ? <AttemptSummary attempt={current} now={now} attempts={job.attempts.length} /> : null}
      <p className="muted small">
        {job.outcome ? 'This result applies' : 'This job applies'} to snapshot{' '}
        <Ident value={job.snapshot_id} copy /> only. Edits made to the working tree after that snapshot are not part
        of it.
      </p>
    </div>
  );
}

function AttemptSummary({ attempt, now, attempts }: { attempt: AttemptView; now: number; attempts: number }) {
  const until = ranUntil(attempt, now);
  return (
    <Card
      title={attempts > 1 ? `Attempt ${attempt.generation} on ${attempt.machine_name}` : `On ${attempt.machine_name}`}
      description={attempts > 1 ? `Earlier attempts are under Details.` : undefined}
      actions={<StatusBadge status={phaseStatus(attempt.phase)} />}
    >
      {attempt.uncertain ? (
        <Callout tone="warn" title="The machine is out of contact">
          The job may still be running there, so its reservation stays held until the machine reports again or is
          known to have restarted.
        </Callout>
      ) : null}
      <Facts columns>
        <Fact label="Machine">
          <Link to={`/machines/${attempt.machine_id}`}>{attempt.machine_name}</Link>
        </Fact>
        <Fact label="Offered">
          <Ago at={attempt.offered_at} now={now} />
        </Fact>
        <Fact label="Ran for">
          {attempt.started_at
            ? `${formatDuration(Math.max(until - attempt.started_at, 0))}${attempt.exited_at ? '' : ' so far'}`
            : 'not started'}
        </Fact>
        <Fact label="Resources released">
          {attempt.released_at ? (
            <Ago at={attempt.released_at} now={now} />
          ) : attempt.exited_at ? (
            `not yet, ${formatDuration(Math.max(now - attempt.exited_at, 0))} after it finished`
          ) : (
            'not yet'
          )}
        </Fact>
      </Facts>
      <CacheMountSummary usage={attempt.usage} />
      <Resources attempt={attempt} until={until} />
    </Card>
  );
}
