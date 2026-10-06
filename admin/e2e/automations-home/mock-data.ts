import type {
  AutomationDetail, AutomationSummary, ListJobDetail, ListJobItem, ListJobSummary, Owner, WorkflowDetail,
  WorkflowSummary,
} from '../../src/components/features/automations/home/automations-home-model'
import type { NewAutomationOptions } from '../../src/components/features/automations/home/new-automation-draft'

// One team's automations, list jobs and workflows, written the way a real
// team's would read. The reader is Ondrej; Marek, Jana and Petra are
// colleagues whose things exist before Ondrej sets up any of his own.

export const NOW = Date.parse('2026-10-06T12:00:00.000Z')
const minutes = (count: number): string => new Date(NOW - count * 60_000).toISOString()
const later = (count: number): string => new Date(NOW + count * 60_000).toISOString()

const you: Owner = { name: 'Ondrej Rafaj', you: true }
const marek: Owner = { name: 'Marek Novák', you: false }
const jana: Owner = { name: 'Jana Dvořáková', you: false }
const petra: Owner = { name: 'Petra Černá', you: false }

export const automations: AutomationSummary[] = [
  { doer: { agent: 'Scout', channel: 'sales', kind: 'agent' }, id: 'morning-summary', lastRun: { at: minutes(300),
    outcome: 'done' }, name: 'Morning sales summary', nextRunAt: later(60 * 19), owner: you,
  start: { kind: 'schedule', text: 'Every weekday at 09:00' }, state: 'on' },
  { doer: { agent: 'CTO', channel: 'engineering', kind: 'agent' }, id: 'ticket-work', lastRun: { at: minutes(25),
    outcome: 'running' }, name: 'Start work on tickets', owner: you,
  start: { kind: 'ticket', text: 'When a person moves a ticket into In progress on Engineering' }, state: 'on' },
  { doer: { kind: 'workflow', workflow: 'Nightly digest' }, id: 'nightly-digest', lastRun: { at: minutes(720),
    outcome: 'skipped' }, name: 'Nightly digest', owner: marek,
  start: { kind: 'schedule', text: 'Every night at 02:00' },
  state: 'stopped', stoppedBecause: 'It missed 02:00 today because Marek Novák’s sign-in could no longer be '
    + 'confirmed.' },
  { doer: { agent: 'CTO', channel: 'website-relaunch', kind: 'agent' }, id: 'spec-review', lastRun: { at: minutes(130),
    outcome: 'done' }, name: 'Review spec changes', owner: marek,
  start: { kind: 'document', text: 'When someone saves a page in Website relaunch › Specs' }, state: 'on' },
  { doer: { agent: 'Scout', channel: 'social', kind: 'agent' }, id: 'post-comments', lastRun: { at: minutes(42),
    outcome: 'done' }, name: 'Answer post comments', owner: jana,
  start: { kind: 'comment', text: 'When someone comments on a post of Nessie on Facebook' }, state: 'on' },
  { doer: { agent: 'CFO', channel: 'finance', kind: 'agent' }, id: 'invoice-check', lastRun: { at: minutes(60 * 30),
    outcome: 'failed' }, name: 'Weekly invoice check', nextRunAt: later(60 * 138), owner: petra,
  start: { kind: 'schedule', text: 'Every Monday at 08:00' }, state: 'on' },
  { doer: { agent: 'Report writer', channel: 'orders', kind: 'agent' }, id: 'shop-orders',
    lastRun: { at: minutes(60 * 98), outcome: 'done' }, name: 'New shop orders', owner: you,
  start: { kind: 'webhook', text: 'When the shop sends an order to Nessie' }, state: 'off' },
]

export const morningSummary: AutomationDetail = {
  ...automations[0]!,
  history: [
    { at: minutes(300), cause: 'the schedule', id: 'r1', outcome: 'done',
      text: 'Scout posted the summary in #sales: 4 new leads, 2 replies waiting, nothing overdue' },
    { at: minutes(300 + 60 * 24 - 157), cause: 'Ondrej Rafaj, with Run now', id: 'r2', outcome: 'done',
      text: 'Scout posted a fresh summary in #sales: 1 new lead since the morning' },
    { at: minutes(300 + 60 * 24), cause: 'the schedule', id: 'r3', outcome: 'done',
      text: 'Scout posted the summary in #sales: 1 new lead, 5 replies waiting' },
    { at: minutes(300 + 60 * 24 * 4), cause: 'the schedule', id: 'r4', outcome: 'failed',
      text: 'Scout could not read #sales: it had been removed from the channel. It was added back the same day.' },
    { at: minutes(300 + 60 * 24 * 5), cause: 'the schedule', id: 'r5', outcome: 'done',
      text: 'Nothing new since the last summary, so Scout updated its last message' },
  ],
  instructions: 'Summarise yesterday in #sales: new leads, replies still waiting, and anything overdue. '
    + 'Keep it under ten lines, most urgent first.',
  updatesLastMessage: true,
}

export const nightlyDigest: AutomationDetail = {
  ...automations[2]!,
  history: [
    { at: minutes(720), cause: 'the schedule', id: 'n1', outcome: 'skipped',
      text: 'Missed: Marek Novák’s sign-in could no longer be confirmed' },
    { at: minutes(720 + 60 * 24), cause: 'the schedule', id: 'n2', outcome: 'done',
      text: 'The workflow ran all 4 steps and posted the digest in #general' },
  ],
  instructions: 'Collect the day’s closed tickets, merged changes and new customers, and post one digest '
    + 'in #general.',
  stoppedDetail: 'It missed 02:00 today because Marek Novák, who set it up, could no longer be confirmed as '
    + 'signed in. Marek can fix it himself by opening it and confirming it is still him. Or you can take it over: '
    + 'it will then use your access instead of Marek’s, and you become its owner.',
  stoppedFix: 'Take it over (use my access)',
}

export const ticketWork: AutomationDetail = {
  ...automations[1]!,
  computers: { state: 'live', text: 'Allowed on Studio Mac, Ondrej’s, since 2 October. Each ticket may use up '
    + 'to 2 hours and $5; all tickets together up to $40 a day.' },
  history: [
    { at: minutes(25), cause: 'Marek Novák moving ENG-142 into In progress', id: 't1', outcome: 'running',
      text: 'CTO is working on ENG-142 “Fix the checkout form validation”' },
    { at: minutes(60 * 5), cause: 'Jana Dvořáková moving ENG-139 into In progress', id: 't2', outcome: 'done',
      text: 'CTO finished ENG-139 and moved it to Review' },
    { at: minutes(60 * 6), cause: 'Scout moving ENG-140 into In progress', id: 't3', outcome: 'skipped',
      text: 'Nothing started: an agent moved the ticket, and only moves made by people count.' },
  ],
  instructions: 'Read the ticket, its comments and documents. Comment a short plan, then do the work. '
    + 'Ask in a comment when something is unclear, and move the ticket to Review when done.',
}

export const automationPages: Record<string, AutomationDetail> = {
  'morning-summary': morningSummary, 'nightly-digest': nightlyDigest, 'ticket-work': ticketWork,
}

export const listJobs: ListJobSummary[] = [
  { id: 'enrichment', name: 'Company enrichment', owner: you, progress: { done: 180, problems: 1, total: 240 },
    resultsTo: 'A new spreadsheet in the Research folder, then the agent Report writer',
    source: 'companies.xlsx · 240 rows',
    state: 'needs_you' },
  { id: 'support-tags', name: 'Tag September support emails', owner: you,
    progress: { done: 410, problems: 0, total: 1204 },
    resultsTo: 'A new CSV file in the Support › Reports folder', source: 'support-september.csv · 1,204 rows',
    state: 'waiting', waitingBecause: 'Waiting: the AI it uses runs on Studio Mac, Ondrej’s computer, which is off '
      + 'or offline. It carries on when that computer is back.' },
  { id: 'faq-translation', name: 'Translate the product FAQ', owner: jana,
    progress: { done: 58, problems: 0, total: 58 },
    resultsTo: 'A new file in the Website relaunch › Translations folder', source: 'faq.json · 58 items',
    state: 'done' },
]

const COMPANIES = ['Acme s.r.o.', 'Brno Robotics', 'Cerna Hora Foods', 'Datlab', 'Elektro Pavlík', 'Flowmon',
  'Graphene Labs', 'Hruška a syn', 'Inventi', 'Jablotron Alarms', 'Kiwi Logistics', 'Lighthouse Media',
  'Moravia Steel', 'Nanoprogress', 'Optimal Energy', 'Pražská Pekárna', 'Qminers', 'Rohlik Partners',
  'Solarpark Litvínov', 'Tatra Trucks Dealer', 'Uniqa Brokers', 'Vltava Rafting', 'Wiko Bikes', 'Xella Stavby',
  'Yoga Studio Anděl']

const item = (index: number): ListJobItem => {
  const n = 176 + index
  const label = COMPANIES[index] ?? `Company ${n}`
  const site = `${label.toLowerCase().replaceAll(' ', '').replaceAll('.', '')}.cz`
  if (n < 181) return { answer: `${site} · ${20 + index * 7} people · Brno`, label, n, state: 'done' }
  if (n === 181) return { label, n, problem: 'The answer did not fit the spreadsheet’s columns: it had no city.',
    state: 'problem' }
  return { label, n, state: 'waiting' }
}

export const enrichment: ListJobDetail = {
  ...listJobs[0]!,
  handTo: { agent: 'Report writer', channel: 'sales', note: 'Pick the twenty best fits and draft an intro for each.' },
  instructions: 'Find the company’s website, how many people work there, and the city of its main office. '
    + 'Answer with website, people and city. If you cannot find one of them, leave it empty.',
  items: Array.from({ length: 25 }, (_, index) => item(index)),
  runsOn: 'Claude Sonnet, with web search',
  startedAt: minutes(60 * 26),
  tries: 3,
}

export const workflows: WorkflowSummary[] = [
  { failedThisWeek: 0, id: 'lead-qualification', lastRun: { at: minutes(60 * 49), outcome: 'done' },
    name: 'Lead qualification', owner: you, startedBy: [], state: 'in_use', steps: ['app', 'agent', 'message'] },
  { failedThisWeek: 2, id: 'nightly-digest', lastRun: { at: minutes(720 + 60 * 24), outcome: 'done' },
    name: 'Nightly digest', owner: marek, startedBy: ['Nightly digest'], state: 'in_use',
    steps: ['app', 'reshape', 'agent', 'message'] },
  { failedThisWeek: 0, id: 'invoice-intake', name: 'Invoice intake', owner: you, startedBy: [], state: 'draft',
    steps: ['app', 'agent'] },
]

export const leadQualification: WorkflowDetail = {
  ...workflows[0]!,
  runs: [
    { at: minutes(60 * 49), cause: 'Ondrej Rafaj, with Run now', id: 'w1', outcome: 'done' },
    { at: minutes(60 * 75), cause: 'Ondrej Rafaj, with Run now', id: 'w2', outcome: 'failed',
      failedStep: '1: DeepCRM did not answer in time' },
    { at: minutes(60 * 76), cause: 'Ondrej Rafaj, with Run now', id: 'w3', outcome: 'done' },
  ],
  stepDetails: [
    { kind: 'app', text: 'Look the company up in DeepCRM' },
    { kind: 'agent', text: 'Scout decides whether it fits our ideal customer, and says why in two sentences' },
    { kind: 'message', text: 'Post the verdict in #sales' },
  ],
}

export const newOptions: NewAutomationOptions = {
  accounts: ['Nessie on Facebook', '@nessie.works on Instagram'],
  agents: [
    { name: 'CTO', role: 'Engineering lead' }, { name: 'Scout', role: 'Research' },
    { name: 'Report writer', role: 'Writes summaries' }, { name: 'CFO', role: 'Finance' },
  ],
  boards: [{ columns: ['Backlog', 'In progress', 'Review', 'Done'], name: 'Engineering' },
    { columns: ['Ideas', 'Writing', 'Published', 'Done'], name: 'Content' }],
  channels: ['sales', 'engineering', 'website-relaunch', 'finance', 'general'],
  spaces: [
    { folders: ['Specs', 'Meeting notes'], name: 'Website relaunch' }, { folders: ['Policies'], name: 'Company' },
  ],
  timeZone: 'Europe/Prague',
  workflows: ['Lead qualification', 'Nightly digest'],
}
