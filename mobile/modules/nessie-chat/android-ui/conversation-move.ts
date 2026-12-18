import { definitiveChatRefusal } from './chat-http-error'
import { isChatId, record, records, roomThreadPath, string, type ChatRecord } from './conversation-model'

export type ConversationPlace = { agentId: string; channelId: string; threadId: string }
type KeptItem = { name: string; kind: string; reason: string }
export type Kept = { from: string; items: KeptItem[] }
type Destination = ConversationPlace & { kept?: Kept }
type MoveState = { kind: 'idle' | 'pending' } | { kind: 'failed' | 'refused'; message: string }
  | { kind: 'moved'; destination: Destination }

const failed = 'The updates were not moved.'
const unconfirmed = 'We couldn’t confirm whether the updates moved.'
const refused = new Map([
  ['CLIENT_REQUEST_ID_REUSED',
    'That attempt can’t be repeated. Choose “Move updates to a new conversation” again to start over.'],
  ['DESTINATION_NOT_FOUND', 'The conversation these updates went to was deleted. Move them again to start a new one.'],
  ['DESTINATION_REFUSED', 'Updates can’t move into that conversation. Move them to a new conversation instead.'],
  ['NOTHING_TO_MOVE', 'Nothing reports into this conversation now.'],
  ['SAME_CONVERSATION', 'These updates already arrive in that conversation.'],
  ['SKIP_WHEN_EMPTY', 'This schedule posts only when its conversation has something new, so it stays here.'],
  ['THREAD_NOT_FOUND', 'These updates were already moved, or this conversation is gone.'],
])

export function mayMoveConversationUpdates(channel: ChatRecord, item: ChatRecord | null | undefined, agent: string) {
  return Boolean(agent && channel.type === 'dm' && !channel.isGroupDm && item && item.isGeneral === false
    && item.agentId === agent && record(item.channel).id === channel.id && string(record(item.source).kind))
}

function moveFailure(error: unknown): MoveState {
  const { errorCode } = record(error)
  return definitiveChatRefusal(error)
    ? { kind: 'refused', message: refused.get(string(errorCode)) ?? failed }
    : { kind: 'failed', message: unconfirmed }
}

function destination(value: unknown, from: ConversationPlace): Destination {
  const result = record(value)
  const threadId = string(result.threadId)
  if (result.channelId !== from.channelId || result.agentId !== from.agentId || threadId === from.threadId
    || !isChatId(threadId) || typeof result.repeated !== 'boolean' || !Array.isArray(result.keptBehind)) {
    throw new Error('Invalid move destination')
  }
  const items = records(result.keptBehind).flatMap(item => {
    const reason = string(item.reason)
    if (reason !== 'already_there' && reason !== 'skip_when_empty') return []
    return [{ kind: string(item.kind), name: string(item.name), reason }]
  })
  return { ...from, threadId, kept: items.length ? { from: from.threadId, items } : undefined }
}

/** Keep only the intent across a route retirement. A new owner always uses its own transport. */
export type MoveAttempts = Map<string, { key: string }>

/** The map belongs to one admitted account and team generation. */

export class ConversationMove {
  private readonly address: string
  private attempt?: { key: string }
  private state: MoveState = { kind: 'idle' }
  private listeners = new Set<() => void>()
  constructor(private from: ConversationPlace, private newId: () => string,
    private post: (path: string, body: { to: 'new'; clientRequestId: string }) => Promise<unknown>,
    private attempts: MoveAttempts = new Map()) {
    this.address = JSON.stringify([from.channelId, from.threadId, from.agentId])
    this.attempt = attempts.get(this.address)
    if (this.attempt) this.state = { kind: 'failed', message: unconfirmed }
  }

  snapshot = () => this.state
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => { this.listeners.delete(notify) }
  }
  private publish(state: MoveState) {
    this.state = state
    this.listeners.forEach(notify => notify())
  }
  private forget() {
    if (this.attempt === this.attempts.get(this.address)) this.attempts.delete(this.address)
    this.attempt = undefined
  }
  dismiss = () => {
    this.forget()
    this.publish({ kind: 'idle' })
  }
  press = async () => {
    if (this.state.kind === 'pending' || this.state.kind === 'moved') return
    const key = this.attempts.get(this.address)?.key || this.newId()
    if (!key) { this.publish({ kind: 'failed', message: failed }); return }
    const attempt = { key }
    this.attempts.set(this.address, attempt)
    this.attempt = attempt
    this.publish({ kind: 'pending' })
    try {
      const path = '/api/v1/agents/threads/' + encodeURIComponent(this.from.threadId) + '/move-updates'
      const value = await this.post(path, { to: 'new', clientRequestId: key })
      if (attempt !== this.attempts.get(this.address)) return
      const to = destination(value, this.from)
      this.publish({ kind: 'moved', destination: to })
    } catch (error) {
      if (attempt !== this.attempts.get(this.address)) return
      const notice = moveFailure(error)
      if (notice.kind === 'refused') this.forget()
      this.publish(notice)
    }
  }

  takeSuccess(visible: boolean) {
    if (!visible || this.state.kind !== 'moved') return
    const to = this.state.destination
    this.dismiss()
    return to
  }
}

/** One instance per admitted origin, user, organisation, team and generation, just like drafts.
 * A route replacement retires the sender before the destination is granted. */
export class MoveArrival {
  private next?: Destination
  private owner?: string

  open(to: Destination) {
    this.next = to.kept ? to : undefined
    this.owner = undefined
    return roomThreadPath(to.channelId, to.threadId)
  }

  enter(owner: string, path: string) {
    if (!this.next) return
    if ((this.owner && this.owner !== owner) || path !== roomThreadPath(this.next.channelId, this.next.threadId)) {
      this.clear()
    } else this.owner = owner
  }

  take(owner: string, place: ConversationPlace) {
    const next = this.next
    if (!next || owner !== this.owner || place.agentId !== next.agentId || place.channelId !== next.channelId
      || place.threadId !== next.threadId) return
    this.clear()
    return next.kept
  }

  retire(owner: string) {
    if (this.owner === owner) this.clear()
  }

  clear() {
    this.next = undefined
    this.owner = undefined
  }
}
