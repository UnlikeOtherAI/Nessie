export type ChatRecord = Record<string, unknown>

export const record = (value: unknown): ChatRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as ChatRecord : {}
export const records = (value: unknown): ChatRecord[] => Array.isArray(value) ? value.map(record) : []
export const string = (value: unknown): string => typeof value === 'string' ? value : ''
export const number = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0
export const isChatId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
export const label = (value: ChatRecord): string =>
  [value.displayName, value.name, value.label, value.title].map(string).find(Boolean) ?? ''

const relativeUnits: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ['day', 86_400], ['hour', 3_600], ['minute', 60], ['second', 1],
]

/** "5 min. ago", as a list says when something last changed; a plain date where the engine cannot say it. */
export function recentTime(timestamp: unknown, language: string | undefined, now = Date.now()): string {
  const parsed = Date.parse(string(timestamp))
  if (!Number.isFinite(parsed)) return ''
  const elapsed = Math.round((parsed - now) / 1000)
  const [unit, seconds] = relativeUnits.find(([, size]) => Math.abs(elapsed) >= size) ?? ['second', 1]
  try {
    return new Intl.RelativeTimeFormat(language || 'en', { style: 'short', numeric: 'auto' })
      .format(Math.round(elapsed / seconds), unit)
  } catch {
    // An engine without relative times still says the day in the app's language, not the device's.
    try { return new Date(parsed).toLocaleDateString(language || undefined, { day: 'numeric', month: 'short' }) }
    catch { return new Date(parsed).toLocaleDateString() }
  }
}

export function transcriptPath(thread: string, root?: string, cursor?: string) {
  const query: string[] = []
  if (root) query.push('rootMessageId=' + encodeURIComponent(root))
  if (cursor) query.push('before=' + encodeURIComponent(cursor))
  return `/api/v1/messaging/threads/${thread}/messages${query.length ? '?' + query.join('&') : ''}`
}

export function refreshesNativeTranscript(name: string, envelope: unknown, channelId: string, threadId: string) {
  if (name === 'connected' || name === 'realtime.gap') return true
  const data = record(record(envelope).data)
  return ['message.new', 'message.reply', 'message.reply.meta', 'message.updated',
    'message.deleted', 'message.disclosure.changed'].includes(name)
    && (data.channelId === undefined || data.channelId === channelId) && data.threadId === threadId
}

const sortKey = (message: ChatRecord) => `${string(message.createdAt)}\u0000${string(message.id)}`
export function mergeTranscript(fetched: ChatRecord[], cached: ChatRecord[], older = false): ChatRecord[] {
  const ordered = new Map<string, ChatRecord>()
  const first = fetched.reduce<string | null>((min, message) => {
    const key = sortKey(message)
    return min === null || key < min ? key : min
  }, null)
  for (const row of cached) {
    if (older || (first !== null && sortKey(row) < first)) ordered.set(string(row.id), row)
  }
  for (const row of fetched) {
    if (string(row.id)) ordered.set(string(row.id), row)
  }
  return [...ordered.values()].sort((left, right) => sortKey(left).localeCompare(sortKey(right)))
}

export const readableMessage = (message: ChatRecord) => message.restricted !== true && message.deletedAt == null
export const canComposeMessage = (channel: ChatRecord, root?: string, parent?: ChatRecord) =>
  channel.viewerCanPost !== false
    && (!root || Boolean(parent && readableMessage(parent) && !parent.requiresConfirmation))

export const messageRoot = (message: ChatRecord) => string(message.rootMessageId) || string(message.id)
export const roomThreadPath = (channelId: string, threadId: string, rootId?: string) =>
  `/channels/${channelId}/threads/${threadId}${rootId ? `/replies/${rootId}` : ''}`

/** Mirrors TicketWorkStartedSchema.strict() without pulling the server schema barrel into Metro. */
export function canDeleteTicketWorkCard(message: ChatRecord, channel: ChatRecord, dmAgentId?: string) {
  const marker = record(record(message.metadata).ticketWorkStarted)
  return Boolean(dmAgentId && channel.type === 'dm' && !channel.isGroupDm && channel.viewerCanPost !== false
    && channel.viewerIsMember !== false && message.role === 'assistant' && !message.rootMessageId
    && (!message.agentId || message.agentId === dmAgentId) && readableMessage(message)
    && Object.keys(marker).length === 3 && marker.schemaVersion === 1
    && isChatId(marker.workId) && isChatId(marker.taskId))
}

/** Keep first-seen order. A reaction by an agent on behalf of a person is still the agent’s. */
export function messageReactions(message: ChatRecord, viewerId: string) {
  const groups = new Map<string, { emoji: string; count: number; isMine: boolean }>()
  for (const reaction of records(message.reactions)) {
    const emoji = string(reaction.emoji)
    if (!emoji) continue
    const group = groups.get(emoji) ?? { emoji, count: 0, isMine: false }
    group.count += 1
    if (viewerId && reaction.userId === viewerId) group.isMine = true
    groups.set(emoji, group)
  }
  return [...groups.values()]
}

export function messageCommands(message: ChatRecord, channel: ChatRecord, userId: string, root?: string,
  dmAgentId?: string) {
  const readable = readableMessage(message) && message.role !== 'system'
  const canPost = channel.viewerCanPost !== false
  const ownMessage = message.role === 'user' && (message.userId === userId || record(message.author).id === userId)
  const ticketWorkCard = canDeleteTicketWorkCard(message, channel, dmAgentId)
  return {
    readable,
    reply: readable && canPost && !root && !message.requiresConfirmation,
    react: readable && canPost,
    copyText: readable && Boolean(string(message.content)),
    markUnread: readable && channel.viewerIsMember !== false,
    edit: readable && canPost && ownMessage && !message.requiresConfirmation,
    delete: (readable && canPost && ownMessage) || ticketWorkCard,
    ticketWorkCard,
    thought: readable ? string(record(message.metadata).postedByRunId) : '',
  }
}

type Exchange = { id: string; root: string; requester: string; agentId?: string }

export function startChatRun<T extends Exchange>(runs: T[], next: T): T[] {
  if (runs.some(run => run.id === next.id)) return runs
  return [...runs.filter(run => !next.requester || run.requester !== next.requester ||
    run.agentId !== next.agentId || run.root !== next.root), next]
}

export function transcriptEntries<T extends { id: string; text: string; replyStartedAt?: string }>(
  messages: ChatRecord[], runs: T[],
) {
  const completed = new Set<string>()
  const rows = messages.map(row => {
    const meta = record(row.metadata)
    const started = row.role === 'assistant' && string(meta.replyStartedAt)
    if (started) completed.add(string(meta.postedByRunId))
    return { row, at: started || string(row.createdAt) }
  })
  const pending = runs.filter(run => !completed.has(run.id))
  const replies = pending.filter(run => run.text).map(run => ({ run, at: run.replyStartedAt || 'Z' }))
  const entries = [...rows, ...replies].sort((a, b) => a.at.localeCompare(b.at))
  return { entries, pending }
}
