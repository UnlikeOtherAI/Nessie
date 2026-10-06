import type { AutomationDoer, StartKind } from './automations-home-model'

// What New automation collects, step by step, and the sentences it reads back
// on the last step. The real editor's fields map onto these one to one; the
// raw timing (cron) and the event filter stay under "Advanced" there too.

export type Repeat = 'daily' | 'every' | 'once' | 'weekdays' | 'weekly'

export type AutomationDraft = {
  comment: { account: string; mode: 'reply' | 'suggest' }
  doer: AutomationDoer
  document: { folder: string; on: 'publish' | 'save'; space: string }
  instructions: string
  kind: StartKind | null
  name: string
  schedule: { date: string; day: string; everyN: number; everyUnit: 'hours' | 'minutes'; repeat: Repeat; time: string }
  ticket: { board: string; columns: string[]; onAssign: boolean }
  updatesLastMessage: boolean
}

/** What the person can choose from; the real flow reads these from the team. */
export type NewAutomationOptions = {
  accounts: string[]
  agents: Array<{ name: string; role: string }>
  boards: Array<{ columns: string[]; name: string }>
  channels: string[]
  spaces: Array<{ folders: string[]; name: string }>
  timeZone: string
  workflows: string[]
}

export const emptyDraft = (options: NewAutomationOptions): AutomationDraft => ({
  comment: { account: options.accounts[0] ?? '', mode: 'suggest' },
  doer: { agent: '', channel: '', kind: 'agent' },
  document: { folder: '', on: 'save', space: options.spaces[0]?.name ?? '' },
  instructions: '',
  kind: null,
  name: '',
  schedule: { date: '2026-10-12', day: 'Monday', everyN: 1, everyUnit: 'hours', repeat: 'weekdays', time: '09:00' },
  ticket: { board: options.boards[0]?.name ?? '', columns: [], onAssign: false },
  updatesLastMessage: false,
})

const scheduleSentence = (schedule: AutomationDraft['schedule']): string => {
  switch (schedule.repeat) {
    case 'daily': return `Every day at ${schedule.time}`
    case 'weekdays': return `Every weekday at ${schedule.time}`
    case 'weekly': return `Every ${schedule.day} at ${schedule.time}`
    case 'every': return schedule.everyN === 1
      ? `Every ${schedule.everyUnit === 'hours' ? 'hour' : 'minute'}`
      : `Every ${schedule.everyN} ${schedule.everyUnit}`
    case 'once': return `Once, on ${new Date(`${schedule.date}T12:00:00Z`).toLocaleDateString('en-GB', {
      day: 'numeric', month: 'long', weekday: 'long' })} at ${schedule.time}`
  }
}

const list = (items: string[]): string =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`

/** What starts it, as the sentence the table and the automation's page will show. */
export const whenSentence = (draft: AutomationDraft): string => {
  switch (draft.kind) {
    case 'schedule': return scheduleSentence(draft.schedule)
    case 'ticket': return draft.ticket.columns.length
      ? `When a person moves a ticket into ${list(draft.ticket.columns)} on ${draft.ticket.board}`
      : `When a ticket is assigned to the agent on ${draft.ticket.board}`
    case 'document': return `When someone ${draft.document.on === 'save' ? 'saves' : 'publishes'} a page in `
      + `${draft.document.space}${draft.document.folder ? ` › ${draft.document.folder}` : ''}`
    case 'comment': return `When someone comments on a post of ${draft.comment.account}`
    case 'webhook': return 'When another app sends something to its web address'
    case 'manual': return 'Only when someone presses Run now'
    default: return ''
  }
}

/** Ready-made instructions, so a person sees what good ones look like before writing their own. */
export const EXAMPLE_INSTRUCTIONS: Record<StartKind, { name: string; text: string }> = {
  comment: { name: 'Answer post comments', text: 'Answer questions about opening hours and prices from our website. '
    + 'Thank people for kind comments. Leave complaints for a person and say so in the thread.' },
  document: { name: 'Review spec changes', text: 'Read what changed. If it contradicts another spec or what the team '
    + 'agreed, say where in the document’s thread and suggest a fix. Otherwise say nothing.' },
  manual: { name: 'Prepare the board meeting', text: 'Collect last month’s numbers from #finance and #sales, list '
    + 'open risks, and draft an agenda in a new document.' },
  schedule: { name: 'Morning sales summary', text: 'Summarise yesterday in #sales: new leads, replies still '
    + 'waiting, and anything overdue. Keep it under ten lines, most urgent first.' },
  ticket: { name: 'Start work on tickets', text: 'Read the ticket, its comments and documents. Comment a short '
    + 'plan, then do the work. Ask in a comment when something is unclear, and move the ticket to Review when done.' },
  webhook: { name: 'New shop orders', text: 'Check the order for a delivery address outside the EU or a total '
    + 'over €2,000, and post those in #orders with the reason. Ignore the rest.' },
}
