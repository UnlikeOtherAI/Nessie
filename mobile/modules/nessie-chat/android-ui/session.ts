import { DEV_SECTIONS } from './dev/devRoutes'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { nativeChatApiOrigin } from '../../../src/lib/native-chat-origin'
import { sectionModel } from './conversation-sections'
import { chatHttpError } from './chat-http-error'
import { MoveArrival, type MoveAttempts } from './conversation-move'

type Grant = Record<string, string>
type Row = Record<string, unknown>
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
type StreamEvent = { owner: string; id: string; event: string; cursor: string; data: string }
type Transport = {
  admit(grant: Grant, origin: string): void
  accounts?(owner: string, wire: string): void
  financeSections?: string[]
  adminScreen?(owner: string, wire: string): void
  retire(owner: string): void
  perform(owner: string, id: string, options: Record<string, string>): Promise<string>
  cancel(owner: string, id: string): void
  addListener(name: 'onChatStream', fn: (e: StreamEvent) => void): { remove(): void }
}
const transport = requireOptionalNativeModule<Transport>('NessieAndroidChat')
const sessions = new Map<string, ChatSession>()
let sessionTokens = new WeakMap<ChatSession, string>()
let drafts = new Map<string, unknown>()
let arrival = new MoveArrival()
let moveAttempts: MoveAttempts = new Map()
let currentScope = ''
let nextCall = 0
let revision = 0
const observers = new Set<() => void>()
export const subscribeChat = (fn: () => void) => { observers.add(fn); return () => { observers.delete(fn) } }
export const chatRevision = () => revision
const changed = () => { revision++; observers.forEach(fn => fn()) }
export const getChatSession = (owner: string) => sessions.get(owner)
function readJson(text?: string): unknown {
  try { return text ? JSON.parse(text) : null } catch { return null }
}
function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.filter((v): v is Row => v !== null && typeof v === 'object') : []
}
export class ChatSession {
  readonly owner: string
  readonly path: string
  readonly userId: string
  readonly organizationId: string
  readonly teamId: string
  readonly generation: string
  readonly teams: Row[]
  readonly drafts: Map<string, unknown>
  readonly moveArrival = arrival
  readonly moveAttempts = moveAttempts
  readonly origin: string
  readonly messageLinkEntry?: string
  private avatars = new Map<string, string>()
  private avatarChars = 0
  private avatarMisses = new Map<string, number>()
  private avatarLoads = new Map<string, Promise<string | undefined>>()
  accounts: Row[] = []
  sections: ReturnType<typeof sectionModel>
  authorizationFailed?: () => void
  constructor(grant: Grant, origin: string, draftStore: Map<string, unknown>) {
    this.owner = grant.owner
    this.path = grant.path
    this.generation = grant.generation
    this.userId = grant.userId
    this.organizationId = grant.organizationId
    this.teamId = grant.teamId
    this.teams = rows(readJson(grant.teams))
    this.sections = sectionModel(readJson(grant.sections), this.path)
    this.messageLinkEntry = grant.messageLinkEntry
    this.origin = origin
    this.drafts = draftStore
  }

  resolveApiUrl(path: string): string {
    if (sessions.get(this.owner) !== this) throw new Error('Retired route')
    if (!path.startsWith('/api/') || path.includes('\\')) throw new Error('Invalid API path')
    const base = new URL(this.origin)
    const target = new URL(path, base)
    if (target.origin !== base.origin || !target.pathname.startsWith('/api/')) throw new Error('Invalid API target')
    return target.href
  }

  mailAttachmentRequest(path: string): { url: string; headers: Record<string, string> } {
    const token = sessionTokens.get(this)
    if (sessions.get(this.owner) !== this || !token) throw new Error('Retired route')
    return {
      url: this.resolveApiUrl(path),
      headers: { Authorization: `Bearer ${token}` },
    }
  }

  notifyUnauthorized(): void {
    if (sessions.get(this.owner) === this) this.authorizationFailed?.()
  }

  private async perform(options: Record<string, string>, id = String(++nextCall)) {
    if (!transport || sessions.get(this.owner) !== this) throw new Error('Retired route')
    try {
      const result = await transport.perform(this.owner, id, options)
      if (sessions.get(this.owner) !== this) throw new Error('Retired route')
      return result
    } catch (error) {
      if (sessions.get(this.owner) === this && error && typeof error === 'object' && 'code' in error
        && error.code === 'HTTP_401') this.authorizationFailed?.()
      throw chatHttpError(error)
    }
  }
  async page(
    path: string,
    method = 'GET',
    body?: unknown,
    opts?: { cacheMode?: 'default' | 'cache-only' | 'force-network'; ifMatch?: string },
  ) {
    const wire = await this.perform({
      kind: 'json',
      path,
      method,
      errorDetail: '1',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(opts?.cacheMode ? { cacheMode: opts.cacheMode } : {}),
      ...(opts?.ifMatch ? { ifMatch: opts.ifMatch } : {}),
    })
    return wire ? JSON.parse(wire) : null
  }
  async request(
    path: string,
    method: string,
    body?: unknown,
    opts?: { cacheMode?: 'default' | 'cache-only' | 'force-network'; ifMatch?: string },
  ) {
    return (await this.page(path, method, body, opts))?.data
  }
  get(path: string, opts?: { cacheMode?: 'default' | 'cache-only' | 'force-network'; ifMatch?: string }) {
    return this.request(path, 'GET', undefined, opts)
  }
  async directMessagePath(userId: string): Promise<string> {
    if (!uuid.test(userId)) throw new Error()
    const channel: Row | null = await this.request('/api/v1/messaging/dm/' + encodeURIComponent(userId), 'POST', {})
    if (typeof channel?.id !== 'string' || !uuid.test(channel.id)) throw new Error()
    return '/channels/' + encodeURIComponent(channel.id)
  }
  async upload(file: { uri: string; name: string; mimeType: string }) {
    const value = await this.perform({ ...file, path: '/api/v1/knowledge/uploads', kind: 'upload', method: 'POST' })
    return JSON.parse(value).data
  }
  async download(path: string, name: string, mimeType?: string, disposition: 'preview' | 'open' = 'preview') {
    const uri = await this.perform({ kind: 'download', method: 'GET', path, name })
    if (disposition === 'open') {
      const { shareAsync } = await import('expo-sharing')
      if (sessions.get(this.owner) !== this) throw new Error('Retired route')
      await shareAsync(uri, { mimeType })
    }
    return uri
  }
  clearAvatars() {
    this.avatarChars = 0
    this.avatars.clear()
    this.avatarMisses.clear()
    this.avatarLoads.clear()
  }
  async avatar(path: string): Promise<string | undefined> {
    if (!path.startsWith('/api/')) return undefined
    const cached = this.avatars.get(path)
    if (cached) {
      this.avatars.delete(path)
      this.avatars.set(path, cached)
      return cached
    }
    const missedAt = this.avatarMisses.get(path)
    if (missedAt !== undefined) {
      if (Date.now() - missedAt < 300_000) return undefined
      this.avatarMisses.delete(path)
    }
    const inflight = this.avatarLoads.get(path)
    if (inflight) return inflight
    const load = (async (): Promise<string | undefined> => {
      try {
        const uri = await this.perform({ kind: 'avatar', method: 'GET', path })
        if (sessions.get(this.owner) !== this || !uri.startsWith('data:image/')) return undefined
        this.avatars.set(path, uri)
        this.avatarChars += uri.length
        while (this.avatars.size > 150 || this.avatarChars > 12 * 1024 * 1024) {
          const oldest = this.avatars.keys().next().value
          if (oldest === undefined) break
          this.avatarChars -= this.avatars.get(oldest)!.length
          this.avatars.delete(oldest)
        }
        this.avatarMisses.delete(path)
        return uri
      } catch {
        if (sessions.get(this.owner) === this) this.avatarMisses.set(path, Date.now())
        return undefined
      }
    })().finally(() => {
      if (this.avatarLoads.get(path) === load) this.avatarLoads.delete(path)
    })
    this.avatarLoads.set(path, load)
    return load
  }
  stream(thread: string, after: string, receive: (event: string, cursor: string, data: unknown) => void,
    signal: AbortSignal) {
    return this.eventStream('/api/v1/messaging/threads/' + encodeURIComponent(thread) + '/stream', after, receive, signal)
  }
  channelEvents(after: string, receive: (event: string, cursor: string, data: unknown) => void,
    signal: AbortSignal) {
    return this.eventStream('/api/v1/messaging/events/stream', after, receive, signal)
  }
  private async eventStream(path: string, after: string,
    receive: (event: string, cursor: string, data: unknown) => void,
    signal: AbortSignal) {
    if (!transport || signal.aborted) return
    const id = String(++nextCall)
    const listener = transport.addListener('onChatStream', event => {
      if (event.owner !== this.owner || event.id !== id || signal.aborted || sessions.get(this.owner) !== this) return
      const data = readJson(event.data)
      if (data !== null) receive(event.event, event.cursor, data)
    })
    const abort = () => transport.cancel(this.owner, id)
    signal.addEventListener('abort', abort, { once: true })
    try {
      await this.perform({ kind: 'stream', path, method: 'GET', after }, id)
    } finally { signal.removeEventListener('abort', abort); listener.remove() }
  }
  messageLink(channel: string, message: Row): string | null {
    const { id, threadId, rootMessageId } = message
    const root = rootMessageId || id
    if (![channel, threadId, id, root].every(v => typeof v === 'string' && uuid.test(v))) return null
    try {
      const target = new URL(this.messageLinkEntry ?? '')
      if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password
        || !target.pathname.endsWith('/login')) return null
      const room = '/channels/' + channel + '/threads/' + threadId
      target.search = new URLSearchParams({ org: this.organizationId, team: this.teamId,
        chat: (root === id ? room : room + '/replies/' + root) + '?message=' + id }).toString()
      return target.href
    } catch { return null }
  }
}

function retire(owner: string) {
  transport?.retire(owner)
  if (!owner) {
    sessions.forEach(s => s.clearAvatars())
    moveAttempts.clear()
    moveAttempts = new Map()
    arrival.clear()
    arrival = new MoveArrival()
    sessions.clear(); sessionTokens = new WeakMap(); drafts.clear(); drafts = new Map(); currentScope = ''
  } else {
    arrival.retire(owner)
    const existing = sessions.get(owner)
    existing?.clearAvatars()
    if (existing) sessionTokens.delete(existing)
    sessions.delete(owner)
  }
  changed()
}
export const androidChatModule = transport && {
  /** The Dev screens this build draws natively (android-ui/dev), advertised to the page. */
  devSections: [...DEV_SECTIONS],
  financeSections: transport.financeSections,
  adminScreen: transport.adminScreen
    ? (owner: string, wire: string) => transport.adminScreen?.(owner, wire) : undefined,
  admit(grant: Grant, origin: string) {
    if (!nativeChatApiOrigin(origin, origin)) return
    const scope = JSON.stringify([origin, grant.generation, grant.userId, grant.organizationId, grant.teamId])
    if (currentScope && currentScope !== scope) retire('')
    currentScope = scope
    const existing = sessions.get(grant.owner)
    if (existing && existing.path !== grant.path) return
    transport.admit(grant, origin)
    if (existing) {
      existing.sections = sectionModel(readJson(grant.sections), grant.path)
      sessionTokens.set(existing, grant.token)
    } else {
      const created = new ChatSession(grant, origin, drafts)
      sessionTokens.set(created, grant.token)
      sessions.set(grant.owner, created)
    }
    changed()
  },
  retire,
  retireScope(generation: string) {
    if (currentScope && JSON.parse(currentScope)[1] === generation) retire('')
  },
  accounts(owner: string, wire: string) {
    transport.accounts?.(owner, wire)
    const session = sessions.get(owner)
    if (session) { session.accounts = rows(readJson(wire)); changed() }
  },
}
