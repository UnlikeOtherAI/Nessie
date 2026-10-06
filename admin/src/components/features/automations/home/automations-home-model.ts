import type { IconName } from '../../../primitives/icons'

// What the Automations screens draw. The shapes are the screens' own — a row
// says what a person decides from (is it on, who does it, did the last run
// work) rather than echoing the trigger, task-set and workflow records — so
// the screens can be approved over mock data before a facade fills them.

/** The person a thing belongs to; `you` marks the reader's own. */
export type Owner = { name: string; you: boolean }

/** A person has set one up themselves; things other people set up do not count. */
export const hasOwn = (rows: ReadonlyArray<{ owner: Owner }>): boolean => rows.some((row) => row.owner.you)

// ---- Automations (today's triggers) ---------------------------------------

/** What starts an automation, grouped the way a person chooses between them. */
export type StartKind = 'comment' | 'document' | 'manual' | 'schedule' | 'ticket' | 'webhook'

export const START_KINDS: Record<StartKind, { example: string; icon: IconName; label: string }> = {
  schedule: { example: 'Every weekday at 09:00, every hour, or once on a date', icon: 'calendarClock',
    label: 'At set times' },
  ticket: { example: 'Someone moves a ticket into In progress, and the agent starts work on it', icon: 'checklist',
    label: 'When a ticket moves on a board' },
  document: { example: 'A page in a project is saved, and the agent reviews what changed', icon: 'fileText',
    label: 'When someone saves a document' },
  comment: { example: 'Someone comments on a post, and the agent drafts or sends a reply', icon: 'message',
    label: 'When someone comments on your Facebook or Instagram post' },
  webhook: { example: 'A shop, a form or a monitoring tool sends something to a web address Nessie gives you',
    icon: 'link', label: 'When another app sends something to Nessie' },
  manual: { example: 'The same job, started by hand whenever you need it', icon: 'play',
    label: 'Only when someone presses Run now' },
}

export const START_ORDER: ReadonlyArray<StartKind> = ['schedule', 'ticket', 'document', 'comment', 'webhook', 'manual']

/** On, turned off by a person, or stopped by Nessie because something it needs changed. */
export type AutomationState = 'off' | 'on' | 'stopped'

export type RunOutcome = 'done' | 'failed' | 'running' | 'skipped'

/** Who carries it out: an agent working in a channel, or a workflow. */
export type AutomationDoer = { agent: string; channel: string; kind: 'agent' } | { kind: 'workflow'; workflow: string }

export type AutomationSummary = {
  doer: AutomationDoer
  id: string
  /** Absent before its first run. */
  lastRun?: { at: string; outcome: RunOutcome }
  name: string
  /** For one that runs at set times and is on. */
  nextRunAt?: string
  /** The person it runs as, who set it up. */
  owner: Owner
  /** What starts it, already as a sentence: "Every weekday at 09:00". */
  start: { kind: StartKind; text: string }
  state: AutomationState
  /** Why it stopped, and what would start it again. */
  stoppedBecause?: string
}

/** One time it started: what started it and what came of it, in words. */
export type AutomationRun = {
  at: string
  cause: string
  id: string
  outcome: RunOutcome
  text: string
}

export type AutomationDetail = AutomationSummary & {
  /** For a ticket automation whose coding work runs on a person's computer. */
  computers?: { state: 'live' | 'not_set_up' | 'paused'; text: string }
  history: AutomationRun[]
  instructions: string
  /** Why it stopped, who can fix it, and what the fix offered here would change. */
  stoppedDetail?: string
  /** The one action that starts a stopped automation again, named as what it does. */
  stoppedFix?: string
  /** When nothing is new, it edits its last message instead of posting another. */
  updatesLastMessage?: boolean
  /** For one started by another app: where that app sends things. */
  webAddress?: string
}

// ---- List jobs (today's batch jobs, task sets) ----------------------------

export type ListJobState = 'cancelled' | 'done' | 'needs_you' | 'paused' | 'waiting' | 'working'

export type ListJobSummary = {
  id: string
  name: string
  owner: Owner
  progress: { done: number; problems: number; total: number }
  /** Where the answers end up, as a sentence. */
  resultsTo: string
  /** What it works through: "companies.xlsx · 240 rows". */
  source: string
  state: ListJobState
  /** For a waiting job: what it waits for and when it carries on, as a sentence. */
  waitingBecause?: string
}

export type ListJobItemState = 'done' | 'problem' | 'skipped' | 'waiting' | 'working'

export type ListJobItem = {
  /** The answer, shortened to one line. */
  answer?: string
  label: string
  n: number
  /** What went wrong and what would fix it. */
  problem?: string
  state: ListJobItemState
}

export type ListJobDetail = ListJobSummary & {
  /** An agent the answers are handed to once the list is done. */
  handTo?: { agent: string; channel: string; note: string }
  instructions: string
  items: ListJobItem[]
  /** The AI model that answers each item, and where it runs. */
  runsOn: string
  startedAt: string
  /** Tries per item before it waits for a person. */
  tries: number
}

// ---- Workflows --------------------------------------------------------------

export type WorkflowStepKind = 'agent' | 'app' | 'message' | 'reshape'

export const STEP_KINDS: Record<WorkflowStepKind, { icon: IconName; label: string }> = {
  agent: { icon: 'bot', label: 'An agent does something you describe' },
  app: { icon: 'apps', label: 'An app is used, such as a search or your CRM' },
  message: { icon: 'message', label: 'A message is posted in a channel' },
  reshape: { icon: 'shapes', label: 'Data is reshaped for the next step' },
}

export type WorkflowSummary = {
  failedThisWeek: number
  id: string
  lastRun?: { at: string; outcome: RunOutcome }
  name: string
  owner: Owner
  /** What starts it: the automations that do, or none (by hand only). */
  startedBy: string[]
  /** A draft is saved but nothing can start it yet. */
  state: 'draft' | 'in_use'
  steps: WorkflowStepKind[]
}

export type WorkflowRun = { at: string; cause: string; failedStep?: string; id: string; outcome: RunOutcome }

export type WorkflowDetail = WorkflowSummary & {
  runs: WorkflowRun[]
  stepDetails: Array<{ kind: WorkflowStepKind; text: string }>
}

export type AutomationsHomeData = {
  automations: AutomationSummary[]
  listJobs: ListJobSummary[]
  workflows: WorkflowSummary[]
}
