import { z } from 'zod'

import { buildChannelMessagePath } from './navigation.js'
import { TaskTypeSummarySchema } from './task-types.js'

/**
 * One kind vocabulary and one card shape for every thing a search hit, a link
 * or a pill can name (docs/plans/2026-12-09-nessie-ontology/kernel.md).
 *
 * The union is closed and `KINDS` below is exhaustive over it, so a kind added
 * here does not compile until it has a label, an icon and a destination, and a
 * consumer that switches over `ObjectKind` does not compile until it handles
 * the new kind. There is no registry to skip by not registering.
 *
 * A reference names a thing; it never grants anything. It carries no team and
 * no parent: the selected team is the session's or the run's, and the owner
 * resolves the parents a destination needs for the viewer asking.
 */
export const OBJECT_KINDS = [
  'agent', 'app', 'board', 'channel', 'computer', 'connection', 'conversation', 'crm_record', 'dashboard',
  'document', 'mail_message', 'mail_thread', 'memory', 'message', 'person', 'project', 'space', 'task_set',
  'terminal', 'ticket', 'trigger',
] as const

export type ObjectKind = (typeof OBJECT_KINDS)[number]

export const ObjectKindSchema = z.enum(OBJECT_KINDS)

/**
 * Earlier wire spellings that keep parsing: one spelling per kind, and saved
 * tool arguments that name the old one still work. `executor` is the storage
 * and protocol name of a Nessie Computer.
 */
export const OBJECT_KIND_ALIASES = { executor: 'computer' } as const satisfies Record<string, ObjectKind>

const isObjectKind = (value: string): value is ObjectKind => (OBJECT_KINDS as readonly string[]).includes(value)

export const parseObjectKind = (value: unknown): ObjectKind | null => {
  if (typeof value !== 'string') return null
  if (isObjectKind(value)) return value
  return Object.hasOwn(OBJECT_KIND_ALIASES, value)
    ? OBJECT_KIND_ALIASES[value as keyof typeof OBJECT_KIND_ALIASES]
    : null
}

/** The kind's own id; a composite id is encoded by `encodeCompositeEntityId`. */
export type EntityRef<K extends ObjectKind = ObjectKind> = {
  kind: K
  id: string
  /** Only for a versioned kind, such as a document version id. */
  version?: string
}

const ENTITY_ID_MAX = 512
const ENTITY_VERSION_MAX = 128

export const EntityRefSchema = z.object({
  kind: ObjectKindSchema,
  id: z.string().min(1).max(ENTITY_ID_MAX),
  version: z.string().min(1).max(ENTITY_VERSION_MAX).optional(),
}).strict()

/**
 * The parts of a composite id, for the kinds whose identity is more than one
 * column. Nothing outside the kind's owner parses these; everyone else treats
 * the encoded id as opaque.
 */
export type CompositeEntityIdParts = {
  /** A connected mailbox thread: Gmail, Microsoft 365 or IMAP, the account, the provider's thread id. */
  mail_thread: readonly [source: string, accountId: string, threadId: string]
  /** A CRM record under the team's selected authority: provider, object type, the provider's record id. */
  crm_record: readonly [provider: string, objectType: string, recordId: string]
}

export const encodeCompositeEntityId = <K extends keyof CompositeEntityIdParts>(
  _kind: K,
  parts: CompositeEntityIdParts[K],
): string => parts.map((part) => encodeURIComponent(part)).join('/')

export const decodeCompositeEntityId = <K extends keyof CompositeEntityIdParts>(
  _kind: K,
  id: string,
): CompositeEntityIdParts[K] | null => {
  const parts = id.split('/')
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) return null
  try {
    return parts.map((part) => decodeURIComponent(part)) as unknown as CompositeEntityIdParts[K]
  } catch {
    return null
  }
}

/** `ticket:6a1f…`, `document:9c2e…@<versionId>`. A composite id keeps its `/` separators. */
export const formatEntityRef = (ref: EntityRef): string =>
  `${ref.kind}:${ref.id}${ref.version ? `@${ref.version}` : ''}`

/**
 * The inverse of `formatEntityRef`, accepting the old kind spellings. A string
 * that does not parse is not a reference, and a parsed one is still only a
 * name: every use resolves it under the caller's authority.
 */
export const parseEntityRef = (value: string): EntityRef | null => {
  const match = /^([a-z_]+):([^\s@]+)(?:@([^\s@]+))?$/.exec(value.trim())
  if (!match) return null
  const kind = parseObjectKind(match[1])
  const id = match[2] ?? ''
  if (!kind || id.length > ENTITY_ID_MAX) return null
  const version = match[3]
  if (version !== undefined && version.length > ENTITY_VERSION_MAX) return null
  return version === undefined ? { kind, id } : { kind, id, version }
}

/**
 * What each kind's destination needs, resolved by the kind's owner for the
 * viewer asking. `null` means the kind has no page of its own.
 */
export type KindPathTargets = {
  agent: { id: string }
  app: { id: string; slug?: string | null }
  board: { id: string; projectId: string }
  channel: { id: string }
  computer: { id: string }
  connection: { id: string; accountKind?: 'provider' | 'mailbox' }
  conversation: { id: string; channelId: string }
  crm_record: { provider: string; teamId: string; recordId: string; surface: 'customers' | 'businesses' }
  dashboard: { id: string; projectId: string }
  document: { id: string; spaceId: string }
  mail_message: { id: string; agentId: string; conversationId: string }
  mail_thread: { source: string; accountId: string; threadId: string }
  memory: null
  message: { id: string; channelId: string; threadId: string; rootMessageId?: string | null }
  person: { id: string; directChannelId: string | null }
  project: { id: string }
  space: { id: string }
  task_set: { id: string }
  terminal: { id: string; computerId: string }
  ticket: { id: string; projectId: string }
  trigger: { id: string }
}

/**
 * A mark from the admin icon library (`admin/src/components/primitives/icons/registry.ts`);
 * the admin's icon test holds every value to that registry.
 */
export type KindIcon =
  | 'apps' | 'book' | 'bot' | 'channel' | 'code' | 'columns' | 'computer' | 'connections' | 'contacts'
  | 'conversations' | 'dashboard' | 'fileText' | 'folder' | 'list' | 'mail' | 'mailboxes' | 'message'
  | 'note' | 'person' | 'squareCheck' | 'zap'

export type KindEntry<K extends ObjectKind> = {
  /** In the admin's `search` namespace (`kinds.<kind>`); native clients carry the same key. */
  labelKey: `kinds.${K}`
  icon: KindIcon
  path: KindPathTargets[K] extends null ? null : (target: KindPathTargets[K]) => string
}

const segment = (value: string, name: string): string => {
  if (!value.trim()) throw new Error(`${name} is required.`)
  return encodeURIComponent(value)
}

/**
 * The exhaustive record. Every destination here is the canonical product
 * route; arriving there still runs that route's own access check.
 */
export const KINDS: { readonly [K in ObjectKind]: KindEntry<K> } = {
  agent: { labelKey: 'kinds.agent', icon: 'bot', path: (t) => `/admin/agents/${segment(t.id, 'id')}` },
  app: {
    labelKey: 'kinds.app', icon: 'apps',
    path: (t) => `/admin/apps/${segment(t.slug ?? t.id, 'id')}`,
  },
  board: {
    labelKey: 'kinds.board', icon: 'columns',
    path: (t) => `/projects/${segment(t.projectId, 'projectId')}/board?board=${segment(t.id, 'id')}`,
  },
  channel: { labelKey: 'kinds.channel', icon: 'channel', path: (t) => `/channels/${segment(t.id, 'id')}` },
  computer: { labelKey: 'kinds.computer', icon: 'computer', path: (t) => `/admin/computers/${segment(t.id, 'id')}` },
  connection: {
    labelKey: 'kinds.connection', icon: 'connections',
    // The email account list names a connected mailbox `mailbox`; every other
    // account (Google, Microsoft) is `comms`.
    path: (t) => `/settings/accounts/${t.accountKind === 'mailbox' ? 'mailbox' : 'comms'}:${segment(t.id, 'id')}`,
  },
  conversation: {
    labelKey: 'kinds.conversation', icon: 'conversations',
    path: (t) => `/channels/${segment(t.channelId, 'channelId')}/threads/${segment(t.id, 'id')}`,
  },
  crm_record: {
    labelKey: 'kinds.crm_record', icon: 'contacts',
    path: (t) => `/comms/${t.surface}/${segment(t.provider, 'provider')}/${segment(t.teamId, 'teamId')}/`
      + segment(t.recordId, 'recordId'),
  },
  dashboard: {
    labelKey: 'kinds.dashboard', icon: 'dashboard',
    path: (t) => `/projects/${segment(t.projectId, 'projectId')}/dashboards/${segment(t.id, 'id')}`,
  },
  document: {
    labelKey: 'kinds.document', icon: 'fileText',
    path: (t) => `/knowledge-base/spaces/${segment(t.spaceId, 'spaceId')}?pageId=${segment(t.id, 'id')}`,
  },
  mail_message: {
    labelKey: 'kinds.mail_message', icon: 'mailboxes',
    path: (t) => `/admin/agents/${segment(t.agentId, 'agentId')}/mailbox?conversation=`
      + `${segment(t.conversationId, 'conversationId')}&message=${segment(t.id, 'id')}`,
  },
  mail_thread: {
    labelKey: 'kinds.mail_thread', icon: 'mail',
    path: (t) => `/channels/inbox/mail/${segment(t.source, 'source')}/${segment(t.accountId, 'accountId')}/threads/`
      + segment(t.threadId, 'threadId'),
  },
  memory: { labelKey: 'kinds.memory', icon: 'note', path: null },
  message: {
    labelKey: 'kinds.message', icon: 'message',
    path: (t) => buildChannelMessagePath({
      channelId: segment(t.channelId, 'channelId'),
      threadId: segment(t.threadId, 'threadId'),
      messageId: segment(t.id, 'id'),
      ...(t.rootMessageId ? { rootMessageId: segment(t.rootMessageId, 'rootMessageId') } : {}),
    }),
  },
  person: {
    labelKey: 'kinds.person', icon: 'person',
    // A person has no page of their own; the card opens the direct conversation when there is one.
    path: (t) => t.directChannelId ? `/channels/${segment(t.directChannelId, 'directChannelId')}` : '/channels',
  },
  project: { labelKey: 'kinds.project', icon: 'folder', path: (t) => `/projects/${segment(t.id, 'id')}` },
  space: { labelKey: 'kinds.space', icon: 'book', path: (t) => `/knowledge-base/spaces/${segment(t.id, 'id')}` },
  task_set: {
    labelKey: 'kinds.task_set', icon: 'list',
    path: (t) => `/admin/automations/batch-jobs/${segment(t.id, 'id')}`,
  },
  terminal: {
    labelKey: 'kinds.terminal', icon: 'code',
    path: (t) => `/admin/computers/${segment(t.computerId, 'computerId')}/sessions/${segment(t.id, 'id')}`,
  },
  ticket: {
    labelKey: 'kinds.ticket', icon: 'squareCheck',
    path: (t) => `/projects/${segment(t.projectId, 'projectId')}/board?task=${segment(t.id, 'id')}`,
  },
  trigger: {
    labelKey: 'kinds.trigger', icon: 'zap',
    path: (t) => `/admin/automations/triggers/${segment(t.id, 'id')}`,
  },
}

/** The one path formatter: a kind and the parents its owner resolved, or null for a kind without a page. */
export const buildEntityPath = <K extends ObjectKind>(kind: K, target: KindPathTargets[K]): string | null => {
  const path = KINDS[kind].path as ((target: KindPathTargets[K]) => string) | null
  return path && target !== null ? path(target) : null
}

export type ParsedEntityPath = {
  [K in ObjectKind]: { kind: K; ref: EntityRef<K>; target: KindPathTargets[K] }
}[ObjectKind]

type PathMatch = (segments: readonly string[], query: URLSearchParams) => ParsedEntityPath | null

const SEGMENT = '([^/]+)'
const pathPattern = (...parts: string[]): RegExp =>
  new RegExp(`^/${parts.join('/')}$`)

const decodeSegment = (raw: string | undefined): string | null => {
  if (!raw) return null
  try {
    const value = decodeURIComponent(raw)
    return value.trim() && value.length <= ENTITY_ID_MAX ? value : null
  } catch {
    return null
  }
}

const queryValue = (query: URLSearchParams, key: string): string | null => {
  const raw = query.get(key)
  if (raw === null) return null
  const value = raw.trim()
  return value && value.length <= ENTITY_ID_MAX ? value : null
}

const matched = <K extends ObjectKind>(kind: K, target: KindPathTargets[K]): ParsedEntityPath => ({
  kind,
  ref: { kind, id: (target as { id: string }).id },
  target,
} as ParsedEntityPath)

const patterns: readonly [ObjectKind, RegExp, PathMatch][] = [
  ['agent', pathPattern('admin', 'agents', SEGMENT), (s) => matchTarget('agent', { id: s[0] })],
  ['app', pathPattern('admin', 'apps', SEGMENT), (s) => matchTarget('app', { id: s[0] })],
  ['board', pathPattern('projects', SEGMENT, 'board'), (s, q) => matchQuery('board', q, 'board', (id) => ({
    id, projectId: s[0] }))],
  ['channel', pathPattern('channels', SEGMENT), (s) => matchTarget('channel', { id: s[0] })],
  ['computer', pathPattern('admin', 'computers', SEGMENT), (s) => matchTarget('computer', { id: s[0] })],
  ['connection', pathPattern('settings', 'accounts', `${SEGMENT}:${SEGMENT}`), (s) => {
    const id = s[1]
    const store = s[0]
    return id && (store === 'comms' || store === 'mailbox')
      ? matched('connection', { id, accountKind: store === 'mailbox' ? 'mailbox' : 'provider' })
      : null
  }],
  ['conversation', pathPattern('channels', SEGMENT, 'threads', SEGMENT), (s, q) => {
    const messageId = queryValue(q, 'messageId')
    return messageId
      ? matchTarget('message', { id: messageId, channelId: s[0], threadId: s[1] })
      : matchTarget('conversation', { id: s[1], channelId: s[0] })
  }],
  ['crm_record', pathPattern('comms', '(customers|businesses)', SEGMENT, SEGMENT, SEGMENT), (s) => {
    const [surface, provider, teamId, recordId] = s
    if (!surface || !provider || !teamId || !recordId) return null
    return {
      kind: 'crm_record',
      ref: { kind: 'crm_record', id: encodeCompositeEntityId('crm_record', [
        provider, surface === 'customers' ? 'contacts' : 'businesses', recordId,
      ]) },
      target: { provider, teamId, recordId, surface: surface as 'customers' | 'businesses' },
    }
  }],
  ['dashboard', pathPattern('projects', SEGMENT, 'dashboards', SEGMENT),
    (s) => matchTarget('dashboard', { id: s[1], projectId: s[0] })],
  ['document', pathPattern('knowledge-base', 'spaces', SEGMENT),
    (s, q) => matchQuery('document', q, 'pageId', (id) => ({ id, spaceId: s[0] }))],
  ['mail_message', pathPattern('admin', 'agents', SEGMENT, 'mailbox'), (s, q) => {
    const conversationId = queryValue(q, 'conversation')
    const agentId = s[0]
    return conversationId && agentId
      ? matchTarget('mail_message', { id: q.get('message') ?? undefined, agentId, conversationId })
      : null
  }],
  ['mail_thread', pathPattern('channels', 'inbox', 'mail', SEGMENT, SEGMENT, 'threads', SEGMENT), (s) => {
    const [source, accountId, threadId] = s
    return source && accountId && threadId ? {
      kind: 'mail_thread',
      ref: { kind: 'mail_thread', id: encodeCompositeEntityId('mail_thread', [source, accountId, threadId]) },
      target: { source, accountId, threadId },
    } : null
  }],
  ['message', pathPattern('channels', SEGMENT, 'threads', SEGMENT, 'replies', SEGMENT), (s, q) => {
    const channelId = s[0]
    const threadId = s[1]
    const rootMessageId = s[2]
    return channelId && threadId && rootMessageId
      ? matchTarget('message', { id: queryValue(q, 'messageId') ?? rootMessageId, channelId, threadId, rootMessageId })
      : null
  }],
  ['project', pathPattern('projects', SEGMENT), (s) => matchTarget('project', { id: s[0] })],
  ['space', pathPattern('knowledge-base', 'spaces', SEGMENT), (s) => matchTarget('space', { id: s[0] })],
  ['task_set', pathPattern('admin', 'automations', 'batch-jobs', SEGMENT),
    (s) => matchTarget('task_set', { id: s[0] })],
  ['terminal', pathPattern('admin', 'computers', SEGMENT, 'sessions', SEGMENT),
    (s) => matchTarget('terminal', { id: s[1], computerId: s[0] })],
  ['ticket', pathPattern('projects', SEGMENT, 'board'), (s, q) => matchQuery('ticket', q, 'task', (id) => ({
    id, projectId: s[0] }))],
  ['trigger', pathPattern('admin', 'automations', 'triggers', SEGMENT), (s) => matchTarget('trigger', { id: s[0] })],
]

type TargetInput<K extends ObjectKind> = { [P in keyof KindPathTargets[K]]: string | null | undefined }

function matchTarget<K extends ObjectKind>(kind: K, target: TargetInput<K>): ParsedEntityPath | null {
  const values = Object.values(target) as (string | null | undefined)[]
  if (values.some((value) => !value?.trim() || value.length > ENTITY_ID_MAX)) return null
  return matched(kind, target as KindPathTargets[K])
}

function matchQuery<K extends ObjectKind>(kind: K, query: URLSearchParams, key: string,
  build: (id: string) => TargetInput<K>): ParsedEntityPath | null {
  const id = queryValue(query, key)
  return id ? matchTarget(kind, build(id)) : null
}

/**
 * The inverse of `buildEntityPath` (and of older search spellings such as
 * `?messageId=` on a thread and `/knowledge-base?spaceId=…&pageId=…`), for a
 * pasted Nessie link or path. `memory` has no path and `/channels` names no
 * person, so neither is produced. Like a parsed reference, a parsed path is a
 * name only: resolving it still runs that destination's own access check.
 */
export const parseEntityPath = (value: string): ParsedEntityPath | null => {
  const text = value.trim()
  if (!text) return null
  let pathname: string
  let query: URLSearchParams
  if (/^https?:\/\//i.test(text)) {
    let url: URL
    try {
      url = new URL(text)
    } catch {
      return null
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null
    pathname = url.pathname
    query = url.searchParams
  } else if (text.startsWith('/')) {
    const hashless = text.split('#', 1)[0] ?? ''
    const [path, search = ''] = hashless.split('?', 2)
    pathname = path ?? ''
    query = new URLSearchParams(search)
  } else {
    return null
  }
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  for (const [, pattern, match] of patterns) {
    const groups = pattern.exec(normalized)
    if (!groups) continue
    const segments = groups.slice(1).map(decodeSegment)
    if (segments.some((segment) => segment === null)) return null
    const result = match(segments as string[], query)
    if (result) return result
  }
  // Older document links named the space and page as query parameters.
  if (normalized === '/knowledge-base') {
    const spaceId = queryValue(query, 'spaceId')
    return matchQuery('document', query, 'pageId', (id) => ({ id, spaceId }))
  }
  return null
}

/**
 * What a card's tile is drawn from. Kinds without one fall back to the
 * record's icon. No profile field here is stored by Nessie: a person's picture
 * comes from UOA through the reader that built the card.
 */
export const EntityVisualSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('agent'),
    avatarAttachmentId: z.string().nullable(),
    avatarBackgroundColor: z.string().nullable(),
    personalAssistantPrincipalId: z.string().nullable(),
    retired: z.boolean(),
    role: z.string().nullable(),
  }).strict(),
  z.object({
    type: z.literal('person'),
    avatarAttachmentId: z.string().nullable(),
    avatarUrl: z.string().nullable(),
  }).strict(),
  z.object({ type: z.literal('app'), iconUrl: z.string().nullable() }).strict(),
  z.object({
    type: z.literal('project'),
    avatarAttachmentId: z.string().nullable(),
    avatarEmoji: z.string().nullable(),
    visibility: z.enum(['public', 'protected', 'private']),
  }).strict(),
  z.object({ type: z.literal('room'), visibility: z.enum(['public', 'protected', 'private']) }).strict(),
  /** A ticket's type, drawn before its title: what a ticket result is scanned for. */
  z.object({ type: z.literal('ticket_type'), taskType: TaskTypeSummarySchema }).strict(),
])
export type EntityVisual = z.infer<typeof EntityVisualSchema>

/**
 * What this viewer may receive about one thing, decided by its owner: metadata
 * only, short enough to render in about 40 tokens. The destination is already
 * resolved for this viewer (parents included); `null` means it opens nothing.
 * A field the viewer may not see is absent, never redacted in place.
 */
export const EntityCardSchema = z.object({
  ref: EntityRefSchema,
  title: z.string().max(300),
  /** One line of context the viewer may read: board and project, room and author, space, mailbox. */
  context: z.string().max(300).nullable(),
  /** The owner's own state token (a ticket's status, a document's status), untranslated. */
  state: z.string().max(64).nullable(),
  updatedAt: z.string().datetime().nullable(),
  destination: z.string().max(2048).nullable(),
  visual: EntityVisualSchema.nullable(),
}).strict()

export type EntityCard<K extends ObjectKind = ObjectKind> =
  Omit<z.infer<typeof EntityCardSchema>, 'ref'> & { ref: EntityRef<K> }

/**
 * Where an edge between two things comes from (kernel.md → "Link type"). A
 * closed vocabulary: a link that is none of these does not fit `relatedEntities`.
 * `fk`, `join`, `content` and `identity` are read from Nessie's own database;
 * `external` is answered by the service that owns the far end, and nothing is
 * stored here.
 */
export const ENTITY_LINK_SOURCES = ['fk', 'join', 'content', 'identity', 'external'] as const
export type EntityLinkSource = (typeof ENTITY_LINK_SOURCES)[number]

/**
 * One kind of edge, declared by the package that owns it and read through that
 * owner's reader from each end. The declaration carries no database code.
 *
 * From each end the link is one group a person can ask for: `id` and
 * `labelKey` name the group seen from the `from` end, `inverse` the group seen
 * from the `to` end. The keys belong to the admin's `search` namespace.
 */
export type EntityLinkType<
  Id extends string = string,
  From extends ObjectKind = ObjectKind,
  To extends ObjectKind = ObjectKind,
> = {
  readonly id: Id
  readonly labelKey: string
  readonly source: EntityLinkSource
  readonly from: From
  readonly to: To
  readonly inverse: { readonly id: string; readonly labelKey: string }
}

/** Keeps the literal kinds in the declaration's type, so a reader is bound to its link's ends. */
export const defineLinkType = <Id extends string, From extends ObjectKind, To extends ObjectKind>(
  link: EntityLinkType<Id, From, To>,
): EntityLinkType<Id, From, To> => link
