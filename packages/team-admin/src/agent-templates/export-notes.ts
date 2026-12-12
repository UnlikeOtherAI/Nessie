import type { AgentStoreGrantNeed } from '@nessie/schemas'
import type { AgentPackageApp } from '@nessie/schemas/agent-packages'

/*
 * The two notes an exported package starts with (docs/standards/agent-
 * templates.md → "The two notes"), written from what the agents had: what a
 * person has to connect before they work as they did (`INSTALL.md`), and what
 * the lead goes through with whoever adds it, its schedules included
 * (`IMPORT.md`). Both are plain text a superuser edits before publishing. A
 * note names kinds of things and apps by their catalogue name; it never names
 * a person, an address, a channel or an id of the team it came from.
 */

/** A trigger as the note describes it. */
export type ExportedTrigger = {
  checklist: string | null
  description: string | null
  kind: 'schedule' | 'other'
  name: string
  prompt: string | null
  /** For a schedule: `cron` with its time zone, or every so many minutes. */
  timing: { cron: string; timezone: string | null } | { intervalMinutes: number } | null
  type: string
}

export type ExportedAgentFacts = {
  apps: readonly AgentPackageApp[]
  clientsChannels: number
  memoryEnabled: boolean
  name: string
  needs: readonly AgentStoreGrantNeed[]
  /** It ran on its owner's own model, which does not travel. */
  ownModel: boolean
  triggers: readonly ExportedTrigger[]
}

const NEED_LINES: Record<AgentStoreGrantNeed, string> = {
  calendar: 'It read or wrote a calendar. Connect a calendar account and allow it under its Access.',
  cloud_browser: 'It used the cloud browser. Allow the browser under its Access, and sign it in where it needs a login.',
  computer: 'It worked on a computer. Share a computer with it under Computers.',
  connected_mailbox: 'It read a connected mailbox. Connect the mailbox and give it access under its Access.',
  deep_water: 'It ran deep research. Switch deep research on for it under its Access.',
  mailbox: 'It had an email address of its own. Give it one under its Access.',
  protected_tools: 'It had tools that need a person\'s grant. Grant the ones it should have under its Access.',
  send_mail: 'It sent email. Allow it to send under its Access.',
}

const TRIGGER_WORDS: Record<string, string> = {
  document_changed: 'When a document changed',
  event: 'When something happened in the team',
  interval: 'On a schedule',
  scheduled: 'On a schedule',
  ticket_changed: 'When a ticket changed',
  webhook: 'When another system called it',
}

const PROMPT_MAX_CHARS = 4000

const quoted = (text: string): string[] => {
  const shown = text.length > PROMPT_MAX_CHARS ? `${text.slice(0, PROMPT_MAX_CHARS)}\n(shortened)` : text
  return shown.split(/\r?\n/u).map((line) => `> ${line}`.trimEnd())
}

const needLines = (agent: ExportedAgentFacts): string[] => [
  ...agent.apps.map((app) => `- Connect **${app.name}** under Apps. It used ${app.toolIds.length === 1
    ? 'one of its tools' : `${app.toolIds.length} of its tools`}; they are switched on for it once the app is `
    + 'connected when it is added.'),
  ...agent.needs.map((need) => `- ${NEED_LINES[need]}`),
  ...(agent.clientsChannels > 0
    ? ['- It answered customers on Clients channels. Add it to the channels it should answer on.'] : []),
  ...(agent.ownModel
    ? ['- It ran on its owner\'s own model. Choose a level for it, or one of your own models.'] : []),
  ...(agent.memoryEnabled
    ? ['- It kept memories. Switch memory on for it under Advanced, Memories, if it should here.'] : []),
]

/** `INSTALL.md`; null when no agent needs anything connected. */
export const installNote = (lead: string, agents: readonly ExportedAgentFacts[]): string | null => {
  const sections = agents.flatMap((agent) => {
    const lines = needLines(agent)
    return lines.length > 0 ? [`## ${agent.name}`, '', ...lines, ''] : []
  })
  if (sections.length === 0) return null
  return [
    `# What ${lead} needs before it works as it did`,
    '',
    'This package holds the agents and how they are set up. It holds no account, key, login or connection. '
      + 'Connect these in the team that adds it. Keys and passwords go into the app\'s own connection form, '
      + 'never into a conversation.',
    '',
    ...sections,
  ].join('\n').trim()
}

const timingWords = (timing: ExportedTrigger['timing']): string => {
  if (!timing) return 'no time recorded'
  if ('intervalMinutes' in timing) return `every ${timing.intervalMinutes} minutes`
  return `\`${timing.cron}\`${timing.timezone ? ` in ${timing.timezone}` : ', in no named time zone'}`
}

const triggersOf = (agents: readonly ExportedAgentFacts[], kind: ExportedTrigger['kind']) =>
  agents.flatMap((agent) => agent.triggers.filter((trigger) => trigger.kind === kind)
    .map((trigger) => ({ agent: agent.name, trigger })))

/** The schedules and other triggers the agents had, as the sections of `IMPORT.md` that list them; '' when none. */
export const triggerSections = (agents: readonly ExportedAgentFacts[]): string => {
  const schedules = triggersOf(agents, 'schedule')
  const others = triggersOf(agents, 'other')
  return [
    ...(schedules.length > 0 ? ['## Schedules'] : []),
    ...schedules.flatMap(({ agent, trigger }) => [
      '',
      `### ${agent}: ${trigger.name}`,
      '',
      `- When: ${timingWords(trigger.timing)}`,
      ...(trigger.checklist ? [`- It runs the checklist "${trigger.checklist}".`] : []),
      ...(trigger.prompt ? ['- What it does:', '', ...quoted(trigger.prompt)] : []),
    ]),
    ...(schedules.length > 0 && others.length > 0 ? [''] : []),
    ...(others.length > 0 ? ['## Other triggers'] : []),
    ...others.flatMap(({ agent, trigger }) => [
      '',
      `### ${agent}: ${trigger.name}`,
      '',
      `- ${TRIGGER_WORDS[trigger.type] ?? 'On a trigger'}.`,
      ...(trigger.description ? [`- ${trigger.description}`] : []),
      ...(trigger.prompt ? ['- What it did:', '', ...quoted(trigger.prompt)] : []),
    ]),
  ].join('\n').trim()
}

/**
 * A lead's own `IMPORT.md` with the triggers the agents have now. A note that
 * already lists its schedules is its author's and is left exactly as written.
 */
export const withTriggerSections = (note: string, agents: readonly ExportedAgentFacts[]): string => {
  const sections = triggerSections(agents)
  return sections && !/^## Schedules\s*$/mu.test(note) ? `${note.trim()}\n\n${sections}` : note.trim()
}

/** `IMPORT.md`; null when there is nothing to connect and nothing to set up. */
export const afterImportNote = (
  lead: string,
  agents: readonly ExportedAgentFacts[],
  hasInstallNote: boolean,
): string | null => {
  const schedules = triggersOf(agents, 'schedule')
  const others = triggersOf(agents, 'other')
  if (!hasInstallNote && schedules.length === 0 && others.length === 0) return null
  const steps = [
    'Say in two or three sentences what you do.',
    ...(hasInstallNote ? ['Go through `INSTALL.md`, beside this file in your documents, with the person. Offer to '
      + 'connect what can be connected from this conversation, and say where they connect the rest.'] : []),
    ...(schedules.length > 0 ? ['Go through the schedules below with the person. For each one ask whether they '
      + 'want it, and confirm its time, its time zone and where it should post. Create a schedule only after '
      + 'the person has agreed to it.'] : []),
    ...(others.length > 0 ? ['Tell the person about the other triggers below. They depended on things only the '
      + 'original team has, so ask whether to set up something like them here.'] : []),
  ]
  return [
    `# After ${lead} is added to a team`,
    '',
    `${lead}, read this in your first conversation with the person who added you, and go through it with them.`,
    '',
    ...steps.map((step, index) => `${index + 1}. ${step}`),
    '',
    triggerSections(agents),
  ].join('\n').trim()
}
