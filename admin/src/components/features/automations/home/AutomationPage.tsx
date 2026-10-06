import { useState, type ReactNode } from 'react'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { TabBar } from '../../../primitives/TabBar'
import { DataTable } from '../../../shared/DataTable'
import { Section } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { PageWithHelp } from '../../../shared/PageWithHelp'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import {
  ago, at, AUTOMATION_STATE, doerText, inTime, KindMark, MockPager, OUTCOME, StatePill,
} from './automation-parts'
import { automationPageHelp } from './automations-help'
import { START_KINDS, type AutomationDetail } from './automations-home-model'

export const AUTOMATION_TABS = ['overview', 'history'] as const
export type AutomationTab = (typeof AUTOMATION_TABS)[number]

type AutomationPageProps = {
  automation: AutomationDetail
  initialTab?: AutomationTab
  now: number
  onBack: () => void
  onEdit: () => void
}

/** A label and its answer, one per line: the definition list the overview is made of. */
const Fact = ({ children, label }: { children: ReactNode; label: string }) => (
  <div className="grid gap-1 border-b border-[color:var(--sep)] py-3 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
    <dt className="text-sm text-[color:var(--tx3)]">{label}</dt>
    <dd className="min-w-0 text-sm text-[color:var(--tx)]">{children}</dd>
  </div>
)

const lastRunSentence = (automation: AutomationDetail, now: number): string => {
  const last = automation.lastRun
  if (!last) return 'It has not run yet.'
  const when = ago(last.at, now)
  switch (last.outcome) {
    case 'running': return `It is running now; it started ${when}.`
    case 'skipped': return `It missed its last run, ${when}.`
    case 'failed': return `Its last run, ${when}, failed.`
    default: return `Its last run, ${when}, finished.`
  }
}

const rightNow = (automation: AutomationDetail, now: number): string => {
  const last = lastRunSentence(automation, now)
  if (automation.state === 'off') return `Turned off: it will not run until someone turns it on. ${last}`
  if (automation.state === 'stopped') return `Needs fixing: it will not run until someone fixes it. ${last}`
  return automation.nextRunAt
    ? `On. Next run ${inTime(automation.nextRunAt, now)}, ${at(automation.nextRunAt)}. ${last}`
    : `On: it runs each time this happens. ${last}`
}

const Overview = ({ automation, now, onShowHistory }: { automation: AutomationDetail; now: number;
  onShowHistory: () => void }) => (
  <div className="grid gap-8">
    <Section title="Right now">
      <p className="text-sm text-[color:var(--tx2)]">
        {rightNow(automation, now)}{' '}
        <button className="text-[color:var(--lnk)] hover:underline" onClick={onShowHistory} type="button">
          See every run
        </button>
      </p>
    </Section>
    <Section title="What it does">
      <dl className="grid border-t border-[color:var(--sep)]">
        <Fact label="Starts">{automation.start.text}</Fact>
        <Fact label="Who does it">
          {automation.doer.kind === 'agent'
            ? <>
              {automation.doer.agent}, working in{' '}
              <span className="text-[color:var(--lnk)]">#{automation.doer.channel}</span>
            </>
            : <>The workflow <span className="text-[color:var(--lnk)]">{automation.doer.workflow}</span></>}
        </Fact>
        {automation.doer.kind === 'agent' ? (
          <Fact label="What it is told">
            <span className="block whitespace-pre-line text-[color:var(--tx2)]">{automation.instructions}</span>
          </Fact>
        ) : (
          <Fact label="What it does">
            Runs the workflow’s steps, in order. Its steps are on the workflow’s page.
          </Fact>
        )}
        <Fact label="Uses the access of">
          {automation.owner.you ? 'You' : automation.owner.name}.{' '}
          <span className="text-[color:var(--tx2)]">
            {automation.doer.kind === 'agent' ? automation.doer.agent : 'The workflow’s agents'} can only open
            channels, files and apps that both {automation.owner.you ? 'you' : automation.owner.name} and
            {' '}{automation.doer.kind === 'agent' ? automation.doer.agent : 'they'} are allowed to open.
          </span>
        </Fact>
        {automation.updatesLastMessage && automation.doer.kind === 'agent' ? (
          <Fact label="If nothing is new">
            It edits its previous message in #{automation.doer.channel} instead of posting a new one.
          </Fact>
        ) : null}
      </dl>
    </Section>
    {automation.computers ? (
      <Section
        description="Coding work on its tickets runs on a person’s own computer, and only after they confirm it."
        title="Coding on a computer"
      >
        <p className="text-sm text-[color:var(--tx2)]">{automation.computers.text}</p>
      </Section>
    ) : null}
    {automation.webAddress ? (
      <Section
        description={'Paste these into the other app. Anyone with both can start this automation, so keep the '
          + 'key secret.'}
        title="Where the other app sends things"
      >
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 break-all rounded-md bg-[color:var(--overlay-weak)] px-2 py-1 text-xs">
            {automation.webAddress}
          </code>
          <button className="admin-button admin-button-secondary inline-flex items-center gap-1.5" type="button">
            <Icon name="copy" size="sm" />Copy address
          </button>
          <button className="admin-button admin-button-secondary" type="button">Show the secret key</button>
        </div>
      </Section>
    ) : null}
  </div>
)

const History = ({ automation }: { automation: AutomationDetail }) => (
  <DataTable
    columns={[
      { key: 'when', header: 'When', width: '10rem', render: (run) => (
        <span className="grid gap-1">
          <span className="text-sm text-[color:var(--tx2)]">{at(run.at)}</span>
          <span className="sm:hidden"><StatePill word={OUTCOME[run.outcome]} /></span>
        </span>
      ) },
      { key: 'what', header: 'What happened', render: (run) => (
        <span className="grid gap-0.5">
          <span className="text-sm text-[color:var(--tx)]">{run.text}</span>
          <span className="text-xs text-[color:var(--tx3)]">Started by {run.cause}</span>
        </span>
      ) },
      { key: 'outcome', header: 'Result', secondary: true, width: '8rem',
        render: (run) => <StatePill word={OUTCOME[run.outcome]} /> },
    ]}
    empty="It has not run yet."
    expandable={false}
    label={`${automation.name} history`}
    layout="fixed"
    onRowClick={() => undefined}
    rowActionLabel={(run) => `Open the conversation for the run of ${at(run.at)}`}
    rowKey={(run) => run.id}
    rows={automation.history}
  />
)

/**
 * One automation: whether it is working (Overview) and what it did (History).
 * A stopped one says why and offers the one fix at the top. Editing opens the
 * same steps as New automation; turning off and deleting sit in one menu, as
 * a person would name them.
 */
export const AutomationPage = ({ automation, initialTab = 'overview', now, onBack, onEdit }: AutomationPageProps) => {
  const [tab, setTab] = useState<AutomationTab>(initialTab)
  const canRunNow = automation.start.kind === 'schedule' || automation.start.kind === 'manual'
  const actions: PageHeaderAction[] = [
    ...(canRunNow && automation.state === 'on' ? [{ icon: 'play' as const, id: 'run', label: 'Run now',
      onSelect: () => undefined, priority: 60 }] : []),
    { icon: 'pencil', id: 'edit', label: 'Edit', onSelect: onEdit, priority: 50 },
    { id: 'more', items: [
      automation.state === 'off'
        ? { id: 'on', label: 'Turn on', onSelect: () => undefined }
        : { id: 'off', label: 'Turn off', onSelect: () => undefined },
      { id: 'sep', kind: 'separator' },
      { id: 'delete', label: 'Delete automation…', onSelect: () => undefined },
    ], kind: 'menu', label: 'Turn off or delete', priority: 20 },
  ]
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        backLabel="Back to Automations"
        eyebrow="Automations"
        leading={<KindMark icon={START_KINDS[automation.start.kind].icon} />}
        onBack={onBack}
        subtitleContent={
          <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx3)]">
            <StatePill word={AUTOMATION_STATE[automation.state]} />
            <span>{automation.start.text} · {doerText(automation.doer)}</span>
          </div>
        }
        tabs={
          <TabBar
            ariaLabel="Automation sections"
            collapse="never"
            items={[
              { label: 'Overview', value: 'overview' },
              { count: automation.history.length, label: 'History', value: 'history' },
            ]}
            onChange={setTab}
            value={tab}
          />
        }
        title={automation.name}
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <PageWithHelp help={automationPageHelp}>
          {automation.state === 'stopped' ? (
            <Notice role="alert" tone="warning">
              <span className="flex flex-wrap items-center justify-between gap-3">
                <span><strong>It needs fixing.</strong> {automation.stoppedDetail ?? automation.stoppedBecause}</span>
                {automation.stoppedFix ? (
                  <button className="admin-button admin-button-primary" type="button">{automation.stoppedFix}</button>
                ) : null}
              </span>
            </Notice>
          ) : null}
          {tab === 'overview'
            ? <Overview automation={automation} now={now} onShowHistory={() => setTab('history')} /> : null}
          {tab === 'history' ? <History automation={automation} /> : null}
        </PageWithHelp>
      </div>
      {tab === 'history' ? <MockPager last={automation.history.length} total={automation.history.length} /> : null}
    </div>
  )
}
