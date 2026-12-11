import { buildEntityPath, KINDS, parseObjectKind, type ObjectKind } from '@nessie/schemas'

type LinkableKind = Exclude<ObjectKind, 'memory'>

const required = (input: Record<string, unknown>, key: string, fallback?: unknown): string => {
  const value = input[key] ?? fallback
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${key} is required.`)
  return value
}

const optional = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null

const paths: { [K in LinkableKind]: (input: Record<string, unknown>, id: string) => string | null } = {
  agent: (_input, id) => buildEntityPath('agent', { id }),
  app: (_input, id) => buildEntityPath('app', { id }),
  board: (input, id) => buildEntityPath('board', { id, projectId: required(input, 'projectId') }),
  channel: (_input, id) => buildEntityPath('channel', { id }),
  computer: (_input, id) => buildEntityPath('computer', { id }),
  connection: (input, id) => buildEntityPath('connection', {
    id, accountKind: input.accountKind === 'mailbox' ? 'mailbox' : 'provider',
  }),
  conversation: (input, id) => buildEntityPath('conversation', { id, channelId: required(input, 'channelId') }),
  crm_record: (input, id) => buildEntityPath('crm_record', {
    provider: required(input, 'provider'), teamId: required(input, 'teamId'),
    recordId: id, surface: input.surface === 'businesses' ? 'businesses' : 'customers',
  }),
  dashboard: (input, id) => buildEntityPath('dashboard', { id, projectId: required(input, 'projectId') }),
  document: (input, id) => buildEntityPath('document', { id, spaceId: required(input, 'spaceId') }),
  mail_message: (input, id) => buildEntityPath('mail_message', {
    id, agentId: required(input, 'agentId'), conversationId: required(input, 'conversationId'),
  }),
  mail_thread: (input, id) => buildEntityPath('mail_thread', {
    source: required(input, 'source'), accountId: required(input, 'accountId'), threadId: id,
  }),
  message: (input, id) => buildEntityPath('message', {
    id, channelId: required(input, 'channelId'), threadId: required(input, 'threadId'),
    ...(optional(input.rootMessageId) ? { rootMessageId: required(input, 'rootMessageId') } : {}),
  }),
  person: (input, id) => buildEntityPath('person', { id, directChannelId: optional(input.directChannelId) }),
  project: (_input, id) => buildEntityPath('project', { id }),
  space: (_input, id) => buildEntityPath('space', { id }),
  task_set: (_input, id) => buildEntityPath('task_set', { id }),
  terminal: (input, id) => buildEntityPath('terminal', { id, computerId: required(input, 'computerId', input.executorId) }),
  ticket: (input, id) => buildEntityPath('ticket', { id, projectId: required(input, 'projectId') }),
  trigger: (_input, id) => buildEntityPath('trigger', { id }),
}

const pathFor = (input: Record<string, unknown>): string => {
  const kind = parseObjectKind(input.kind)
  if (!kind || KINDS[kind].path === null) throw new Error('Choose a supported Nessie resource kind.')
  const id = required(input, 'id')
  const build = paths[kind as LinkableKind] as ((input: Record<string, unknown>, id: string) => string | null)
  const path = build(input, id)
  if (!path) throw new Error('Choose a supported Nessie resource kind.')
  return path
}

/** Name a resolved resource without changing its canonical destination or access. */
export const formatNessieResourceLink = (input: Record<string, unknown>): string => {
  if (typeof input.name !== 'string' || !input.name.trim()) throw new Error('name is required.')
  const path = pathFor(input)
  const label = input.name.replace(/[\\[\]]/g, '\\$&').replace(/[\r\n]/g, ' ')
  return `[${label}](${path})`
}
