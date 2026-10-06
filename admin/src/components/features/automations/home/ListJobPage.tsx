import { useState, type ReactNode } from 'react'
import { Notice } from '../../../primitives/Notice'
import { TabBar } from '../../../primitives/TabBar'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { PageWithHelp } from '../../../shared/PageWithHelp'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { at, ITEM_STATE, KindMark, LIST_JOB_STATE, MockPager, ProgressBar, StatePill } from './automation-parts'
import { listJobPageHelp } from './automations-help'
import type { ListJobDetail } from './automations-home-model'

export const LIST_JOB_TABS = ['items', 'setup'] as const
export type ListJobTab = (typeof LIST_JOB_TABS)[number]

type ListJobPageProps = {
  initialTab?: ListJobTab
  job: ListJobDetail
  onBack: () => void
}

const Fact = ({ children, label }: { children: ReactNode; label: string }) => (
  <div className="grid gap-1 border-b border-[color:var(--sep)] py-3 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
    <dt className="text-sm text-[color:var(--tx3)]">{label}</dt>
    <dd className="min-w-0 text-sm text-[color:var(--tx)]">{children}</dd>
  </div>
)

const Items = ({ job }: { job: ListJobDetail }) => {
  const stuck = job.items.find((item) => item.state === 'problem')
  const working = job.items.find((item) => item.state === 'working')
  return (
    <>
      <div className="grid max-w-xl gap-2">
        <ProgressBar done={job.progress.done} label={`${job.name} progress`} total={job.progress.total} />
        <p className="text-sm text-[color:var(--tx2)]">
          <strong className="text-[color:var(--tx)]">
            {job.progress.done} of {job.progress.total} done{stuck ? ` — waiting for you at item ${stuck.n}` : ''}.
          </strong>{' '}
          {working ? `Working on item ${working.n}, ${working.label}, now.` : null}
          {job.state === 'waiting' && job.waitingBecause ? job.waitingBecause : null}
        </p>
      </div>
      {stuck ? (
        <Notice role="alert" tone="warning">
          <span className="grid gap-3">
            <span>
              <strong>Item {stuck.n}, {stuck.label}, could not be done.</strong> {stuck.problem} The job waits here
              until you retry it or skip it.
            </span>
            <span className="flex flex-wrap gap-2">
              <button className="admin-button admin-button-primary" type="button">Try item {stuck.n} again</button>
              <button className="admin-button admin-button-secondary" type="button">Skip it and carry on</button>
            </span>
          </span>
        </Notice>
      ) : null}
      <DataTable
        columns={[
          { key: 'n', header: '#', width: '4rem',
            render: (item) => <span className="text-sm text-[color:var(--tx3)]">{item.n}</span> },
          { key: 'item', header: 'Item', render: (item) => (
            <span className="grid gap-0.5">
              <span className="font-medium text-[color:var(--tx)]">{item.label}</span>
              <span className={`text-xs sm:hidden ${item.state === 'problem'
                ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--tx3)]'}`}>
                {item.answer ?? ITEM_STATE[item.state].label}
              </span>
            </span>
          ) },
          { key: 'answer', header: 'Answer', secondary: true, render: (item) => (
            <span className={item.state === 'problem'
              ? 'text-sm text-[color:var(--warning-text)]' : 'text-sm text-[color:var(--tx2)]'}>
              {item.answer ?? (item.state === 'problem' ? 'Could not be done' : '—')}
            </span>
          ) },
          { key: 'state', header: 'Status', secondary: true, width: '8rem',
            render: (item) => <StatePill word={ITEM_STATE[item.state]} /> },
        ]}
        empty="No items yet."
        expandable={false}
        label={`${job.name} items`}
        layout="fixed"
        onRowClick={() => undefined}
        rowActionLabel={(item) => `Open item ${item.n}`}
        rowKey={(item) => String(item.n)}
        rows={job.items}
      />
    </>
  )
}

const Setup = ({ job }: { job: ListJobDetail }) => (
  <Section
    description={`These cannot be changed while the job runs. To change them, cancel this job and start a new one; `
      + `the ${job.progress.done} answers so far stay with this job.`}
    title="How it works"
  >
    <dl className="grid border-t border-[color:var(--sep)]">
      <Fact label="Works through">{job.source}</Fact>
      <Fact label="For each item">
        <span className="block whitespace-pre-line text-[color:var(--tx2)]">{job.instructions}</span>
      </Fact>
      <Fact label="Answered by">{job.runsOn}</Fact>
      <Fact label="Answers go to">{job.resultsTo}</Fact>
      {job.handTo ? (
        <Fact label="Then">
          When the list is finished, the agent {job.handTo.agent} picks up the answers in #{job.handTo.channel} and
          is told: <span className="text-[color:var(--tx2)]">“{job.handTo.note}”</span>
        </Fact>
      ) : null}
      <Fact label="Tries per item">{job.tries}, then it waits for you</Fact>
      <Fact label="Started">{at(job.startedAt)}, by {job.owner.you ? 'you' : job.owner.name}</Fact>
    </dl>
  </Section>
)

/**
 * One list job: how far it got and what each item came to (Items), and what
 * it was set up to do (Setup). A stuck item is said at the top with its two
 * ways forward. Pause and Cancel job sit side by side; cancelling confirms.
 */
export const ListJobPage = ({ initialTab = 'items', job, onBack }: ListJobPageProps) => {
  const [tab, setTab] = useState<ListJobTab>(initialTab)
  const running = job.state === 'working' || job.state === 'waiting' || job.state === 'needs_you'
  const actions: PageHeaderAction[] = job.state === 'done' || job.state === 'cancelled' ? [] : [
    running
      ? { id: 'pause', label: 'Pause', onSelect: () => undefined, priority: 50 }
      : { icon: 'play', id: 'resume', label: 'Resume', onSelect: () => undefined, priority: 50 },
    { id: 'cancel', label: 'Cancel job…', onSelect: () => undefined, priority: 40 },
  ]
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        backLabel="Back to List jobs"
        eyebrow="List jobs"
        leading={<KindMark icon="fileSpreadsheet" />}
        onBack={onBack}
        subtitleContent={
          <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx3)]">
            <StatePill word={LIST_JOB_STATE[job.state]} />
            <span>{job.source} · started by {job.owner.you ? 'you' : job.owner.name}</span>
          </div>
        }
        tabs={
          <TabBar ariaLabel="List job sections" collapse="never" onChange={setTab} value={tab}
            items={[
              { count: job.progress.total, label: 'Items', value: 'items' }, { label: 'Setup', value: 'setup' },
            ]} />
        }
        title={job.name}
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <PageWithHelp help={listJobPageHelp}>
          {tab === 'items' ? <Items job={job} /> : <Setup job={job} />}
        </PageWithHelp>
      </div>
      {tab === 'items'
        ? <MockPager first={job.items[0]?.n ?? 1} last={job.items.at(-1)?.n ?? 0} total={job.progress.total} />
        : null}
    </div>
  )
}
