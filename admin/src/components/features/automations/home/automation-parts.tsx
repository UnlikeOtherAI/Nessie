import type { ReactNode } from 'react'
import { Icon, type IconName } from '../../../primitives/icons'
import { Pill, type PillTone } from '../../../primitives/Pill'
import { PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import type {
  AutomationDoer, AutomationState, ListJobItemState, ListJobState, RunOutcome,
} from './automations-home-model'

const PAGE_SIZE = 25

type Word = { label: string; title: string; tone: PillTone }

export const AUTOMATION_STATE: Record<AutomationState, Word> = {
  off: { label: 'Turned off', title: 'Kept, but it does not run until someone turns it on.', tone: 'muted' },
  on: { label: 'On', title: 'Runs at its times, or when its event happens.', tone: 'success' },
  stopped: { label: 'Needs fixing', title: 'Something it needs changed, so it stopped. Open it to see how to fix it.',
    tone: 'warning' },
}

export const OUTCOME: Record<RunOutcome, Word> = {
  done: { label: 'Done', title: 'It ran and finished.', tone: 'success' },
  failed: { label: 'Failed', title: 'It started but could not finish. Open it to see why.', tone: 'danger' },
  running: { label: 'Running now', title: 'It is working at this moment.', tone: 'info' },
  skipped: { label: 'Missed', title: 'It was due, but something stopped it from starting.', tone: 'muted' },
}

export const LIST_JOB_STATE: Record<ListJobState, Word> = {
  cancelled: { label: 'Cancelled', title: 'Stopped for good. Answers so far are kept.', tone: 'muted' },
  done: { label: 'Done', title: 'Every item has an answer or was skipped.', tone: 'success' },
  needs_you: { label: 'Needs you', title: 'An item could not be done. Retry it or skip it.', tone: 'warning' },
  paused: { label: 'Paused', title: 'Paused by a person. Resume carries on where it stopped.', tone: 'muted' },
  waiting: { label: 'Waiting', title: 'Waiting for the AI model to be free or its computer to come online.',
    tone: 'muted' },
  working: { label: 'Working', title: 'An item is being done now.', tone: 'info' },
}

export const ITEM_STATE: Record<ListJobItemState, Word> = {
  done: { label: 'Done', title: 'Answered.', tone: 'success' },
  problem: { label: 'Needs you', title: 'Could not be done. Retry it or skip it.', tone: 'warning' },
  skipped: { label: 'Skipped', title: 'Left out by a person.', tone: 'muted' },
  waiting: { label: 'Not yet', title: 'Waiting its turn.', tone: 'outline' },
  working: { label: 'Working', title: 'Being done now.', tone: 'info' },
}

export const StatePill = ({ word }: { word: Word }) => (
  <Pill height="control" title={word.title} tone={word.tone} uppercase={false}>{word.label}</Pill>
)

/** "CTO in #engineering", or the workflow it starts. */
export const doerText = (doer: AutomationDoer): string =>
  doer.kind === 'agent' ? `${doer.agent} in #${doer.channel}` : `The workflow ${doer.workflow}`

export const ago = (iso: string, now: number): string => {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

export const inTime = (iso: string, now: number): string => {
  const minutes = Math.round((Date.parse(iso) - now) / 60_000)
  if (minutes < 60) return `in ${Math.max(minutes, 1)} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `in ${hours} h`
  const days = Math.round(hours / 24)
  return days === 1 ? 'tomorrow' : `in ${days} days`
}

const WHEN = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', hour: '2-digit', minute: '2-digit', month: 'short', timeZone: 'Europe/Prague', weekday: 'short',
})

/** "Mon 6 Oct, 09:00", in the team's time zone. */
export const at = (iso: string): string => WHEN.format(new Date(iso))

/** The square mark beside a name: what starts it, or what kind of step it is. */
export const KindMark = ({ icon, size = 'md' }: { icon: IconName; size?: 'md' | 'sm' }) => (
  <span className={`flex shrink-0 items-center justify-center rounded-lg bg-[color:var(--overlay-weak)]
    text-[color:var(--tx2)] ${size === 'md' ? 'h-9 w-9' : 'h-7 w-7'}`}>
    <Icon name={icon} size="sm" />
  </span>
)

export const ProgressBar = ({ done, label, total }: { done: number; label: string; total: number }) => (
  <span aria-label={label} aria-valuemax={total} aria-valuemin={0} aria-valuenow={done}
    className="block h-1.5 w-full overflow-hidden rounded-full bg-[color:var(--overlay-weak)]" role="progressbar">
    <span className="block h-full rounded-full bg-[color:var(--accent)]"
      style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
  </span>
)

/**
 * The opening of a tab for someone who has set nothing up yet: what it is in
 * one sentence and the first step, as buttons, right there.
 */
export const FirstStep = ({ children, text, title }: { children: ReactNode; text: string; title: string }) => (
  <section className="grid gap-4">
    <div className="grid max-w-3xl gap-1.5">
      <h2 className="text-lg font-semibold text-[color:var(--tx)]">{title}</h2>
      <p className="text-sm text-[color:var(--tx2)]">{text}</p>
    </div>
    {children}
  </section>
)

/** The heading over things other people set up, shown to someone with none of their own. */
export const OthersHeading = ({ text, title }: { text: string; title: string }) => (
  <div className="grid gap-1 border-t border-[color:var(--sep)] pt-6">
    <h2 className="text-base font-semibold text-[color:var(--tx)]">{title}</h2>
    <p className="text-sm text-[color:var(--tx2)]">{text}</p>
  </div>
)

/**
 * The shared pager under a table, drawn over the mock's rows. The real page
 * feeds it from the paged list facade; its place and controls are the same.
 * A list that fits on one page shows none: "Page 1 of 1" tells nobody anything.
 */
export const MockPager = ({ first = 1, last, total }: { first?: number; last: number; total: number }) => (
  first === 1 && last >= total ? null : <PageFooter>
    <PaginationFooter canNext={last < total} canPrevious={first > 1} label={`${first}–${last} of ${total}`}
      onPageChange={() => undefined} onPageSizeChange={() => undefined} page={Math.floor((first - 1) / PAGE_SIZE)}
      pageCount={Math.max(1, Math.ceil(total / PAGE_SIZE))} pageSize={PAGE_SIZE} />
  </PageFooter>
)
