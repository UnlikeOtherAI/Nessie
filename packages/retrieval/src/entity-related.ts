import {
  ENTITY_RELATED_LIMIT_DEFAULT,
  ENTITY_RELATED_LIMIT_MAX,
  type EntityCard,
  type EntityLinkSource,
  type EntityLinkType,
  type EntityRef,
  type ObjectKind,
  type RelatedGroup,
} from '@nessie/schemas'

import { REMOTE_SEARCH_DEADLINE_MS } from './entity-search.js'
import type { SearchViewer } from './entity-search-types.js'
import { runUnderDeadline } from './remote-deadline.js'

/**
 * `relatedEntities`: "what is connected to this thing"
 * (docs/plans/2026-12-09-nessie-ontology/retrieval.md → "Related").
 *
 * The service owns no rule about any kind or any link. Each link is declared by
 * the package that owns it and read through that owner's reader from each end,
 * so adding a link adds a declaration and a reader and changes nothing here.
 * It keeps five obligations, and its tests prove them:
 *
 * 1. The seed is admitted through its owner first. A seed that is missing,
 *    unreadable or another team's answers the same, and no group is read.
 * 2. Each group asked for is one call to its owner's reader, which admits
 *    inside its own query. A reader returns admitted rows, best first, and
 *    never more than the page size plus one.
 * 3. `more` comes only from that extra admitted row. There are no counts.
 * 4. An authority that cannot answer is reported as unavailable and says
 *    nothing about any row. A hidden row can never cause it.
 * 5. A continuation is sealed to the viewer, the seed, the group and the page
 *    size, and expires.
 */

export class RelatedEntityNotFoundError extends Error {}
/** A group the request named that this surface does not offer from the seed's kind. */
export class RelatedGroupError extends Error {}
export class RelatedEntityCursorError extends Error {}

export type RelatedDirection = 'forward' | 'inverse'

export type RelatedSeedKind<L extends EntityLinkType, D extends RelatedDirection> =
  D extends 'forward' ? L['from'] : L['to']
export type RelatedFarKind<L extends EntityLinkType, D extends RelatedDirection> =
  D extends 'forward' ? L['to'] : L['from']

export type RelatedGroupRequest<S extends ObjectKind = ObjectKind> = {
  viewer: SearchViewer
  seed: EntityRef<S>
  /** Admitted rows wanted: the page size plus one. A reader never returns more. */
  take: number
  /** The position the previous page handed out; null for the first page. */
  after: string | null
  /** Aborted when a remote authority passes the request's deadline. */
  signal: AbortSignal
}

export type RelatedGroupRow<T extends ObjectKind = ObjectKind> = {
  card: EntityCard<T>
  /** Where the page after this row starts; opaque to everyone but the reader. */
  position: string
}

/**
 * One end of one link, bound to its owner's reader. The reader keeps the
 * relationship's own rule, the far end's access rule and, for a stored edge,
 * the live source's rule, all inside one query before any ordering or limit:
 * a row the viewer may not read can never change which rows come back, their
 * order, or whether there are more.
 */
export interface RelatedGroupReader<
  L extends EntityLinkType = EntityLinkType,
  D extends RelatedDirection = RelatedDirection,
> {
  readonly link: L
  readonly direction: D
  read(request: RelatedGroupRequest<RelatedSeedKind<L, D>>): Promise<RelatedGroupRow<RelatedFarKind<L, D>>[]>
}

/** The seed's own read for a viewer, by the kind that owns it. */
export interface RelatedSeedReader<K extends ObjectKind = ObjectKind> {
  readonly kind: K
  admits(viewer: SearchViewer, seed: EntityRef<K>): Promise<boolean>
}

export type AnyRelatedSeedReader = RelatedSeedReader<ObjectKind>
export type AnyRelatedGroupReader = RelatedGroupReader<EntityLinkType, RelatedDirection>

/** A link this surface offers from one end, or withholds because a section is off for the viewer's team. */
export type RelatedGroupEntry =
  | AnyRelatedGroupReader
  | { readonly link: EntityLinkType; readonly direction: RelatedDirection; readonly notOffered: 'section_disabled' }

/**
 * How the service treats a link by where its edge comes from. Exhaustive over
 * the closed sources, so a source added does not compile until it has said
 * whether its authority is local or remote.
 */
export const ENTITY_LINK_AUTHORITY: { readonly [S in EntityLinkSource]: 'local' | 'remote' } = {
  fk: 'local',
  join: 'local',
  content: 'local',
  identity: 'local',
  external: 'remote',
}

export type RelatedContinuation = {
  v: 1
  group: string
  direction: RelatedDirection
  seed: EntityRef
  position: string
  limit: number
  organizationId: string
  teamId: string
  userId: string
  expiresAt: number
}

/** Sealing is the caller's (`@nessie/runtime` `sealOpaqueCursor`); this package never holds the secret. */
export type RelatedContinuationCodec = {
  seal(continuation: RelatedContinuation): string
  /** Returns the opened payload, or throws for a token that does not open. */
  open(token: string): unknown
}

export type RelatedEntitiesInput = {
  viewer: SearchViewer
  seed: EntityRef
  /** The groups asked for, by id; every group offered for the seed's kind when left out. */
  links?: readonly string[]
  limit?: number
  cursor?: string | null
  seeds: readonly AnyRelatedSeedReader[]
  readers: readonly RelatedGroupEntry[]
  continuation: RelatedContinuationCodec
  remoteDeadlineMs?: number
  /** Aborted when the caller's request ends, so no authority is read for nobody. */
  signal?: AbortSignal
  now?: () => number
}

export type RelatedEntitiesResult = { seed: EntityRef; groups: RelatedGroup[] }

const CONTINUATION_TTL_MS = 10 * 60 * 1000
const isDirection = (value: unknown): value is RelatedDirection => value === 'forward' || value === 'inverse'

/** The group a link makes from one of its ends. */
const groupOf = (link: EntityLinkType, direction: RelatedDirection): { id: string; labelKey: string } =>
  direction === 'forward' ? { id: link.id, labelKey: link.labelKey } : link.inverse

const isContinuation = (value: unknown): value is RelatedContinuation => {
  if (!value || typeof value !== 'object') return false
  const payload = value as Record<string, unknown>
  const seed = payload.seed as EntityRef | undefined
  return payload.v === 1
    && typeof payload.group === 'string' && isDirection(payload.direction)
    && typeof seed === 'object' && seed !== null && typeof seed.kind === 'string' && typeof seed.id === 'string'
    && typeof payload.position === 'string' && payload.position.length > 0
    && Number.isInteger(payload.limit) && (payload.limit as number) >= 1
    && (payload.limit as number) <= ENTITY_RELATED_LIMIT_MAX
    && typeof payload.organizationId === 'string' && typeof payload.teamId === 'string' && typeof payload.userId === 'string'
    && typeof payload.expiresAt === 'number'
}

const sameSeed = (left: EntityRef, right: EntityRef): boolean =>
  left.kind === right.kind && left.id === right.id && left.version === right.version

/** Open a continuation and hold it to the viewer, the seed, the group and the request it was issued for. */
const openContinuation = (input: RelatedEntitiesInput, now: number): RelatedContinuation => {
  let opened: unknown
  try {
    opened = input.continuation.open(input.cursor as string)
  } catch {
    throw new RelatedEntityCursorError('Invalid related cursor')
  }
  if (
    !isContinuation(opened) || opened.expiresAt < now
    || !sameSeed(opened.seed, input.seed)
    || input.links?.length !== 1 || opened.group !== input.links[0]
    || opened.organizationId !== input.viewer.organizationId
    || opened.teamId !== input.viewer.teamId || opened.userId !== input.viewer.userId
  ) throw new RelatedEntityCursorError('Invalid related cursor')
  return opened
}

/**
 * The one related read people and agents share. It admits the seed, asks each
 * group's owner for one page of admitted cards, and says which groups could not
 * be read. It counts nothing.
 */
export const relatedEntities = async (input: RelatedEntitiesInput): Promise<RelatedEntitiesResult> => {
  const now = input.now?.() ?? Date.now()
  const continuation = input.cursor ? openContinuation(input, now) : null
  const limit = continuation?.limit ?? input.limit ?? ENTITY_RELATED_LIMIT_DEFAULT

  // 1. The seed, through its owner. Not admitted answers as a missing thing and no group is read.
  const seedReader = input.seeds.find((reader) => reader.kind === input.seed.kind)
  if (seedReader === undefined || !(await seedReader.admits(input.viewer, input.seed))) {
    throw new RelatedEntityNotFoundError('Entity not found')
  }

  // 2. The groups this surface offers from the seed's kind: one end of each link that touches it.
  const offered = input.readers.filter((entry) => entry.direction === 'forward'
    ? entry.link.from === input.seed.kind : entry.link.to === input.seed.kind)
  // The same kind can end both ends of a link (a document linking a document),
  // so a group is keyed by the end it is read from, never by the link alone.
  const byGroup = new Map(offered.map((entry) => [groupOf(entry.link, entry.direction).id, entry]))
  const named = continuation ? [continuation.group] : input.links ?? [...byGroup.keys()]
  const selected = named.map((groupId) => {
    const entry = byGroup.get(groupId)
    if (!entry) throw new RelatedGroupError(`No such group for this kind: ${groupId}`)
    return { groupId, entry }
  })

  // 3. One admitted query per group, in parallel; a continuation continues its one group.
  const signal = input.signal ?? new AbortController().signal
  const groups = await Promise.all(selected.map(async ({ groupId, entry }): Promise<RelatedGroup> => {
    if ('notOffered' in entry) return { group: groupId, state: 'not_offered', reason: entry.notOffered }
    const group = groupOf(entry.link, entry.direction)
    const run = await runUnderDeadline({
      authority: ENTITY_LINK_AUTHORITY[entry.link.source], signal,
      deadlineMs: input.remoteDeadlineMs ?? REMOTE_SEARCH_DEADLINE_MS,
      run: (inner) => entry.read({
        viewer: input.viewer, seed: input.seed, take: limit + 1,
        after: continuation?.group === groupId ? continuation.position : null, signal: inner,
      }),
    })
    if (run.state !== 'ran') return { group: groupId, state: 'unavailable' }
    // 4. The page is the first `limit` admitted rows; only an extra one says there is more.
    const rows = run.value.slice(0, limit)
    const more = run.value.length > limit
    const last = rows.at(-1)
    if (rows.length === 0) return { group: groupId, state: 'empty', labelKey: group.labelKey }
    if (more && !last?.position) throw new Error(`The reader for ${groupId} gave no position for its next page.`)
    // 5. Sealed to this viewer, this seed, this group and this page size.
    const next = more && last
      ? input.continuation.seal({
          v: 1, group: groupId, direction: entry.direction, seed: input.seed, position: last.position, limit,
          organizationId: input.viewer.organizationId, teamId: input.viewer.teamId, userId: input.viewer.userId,
          expiresAt: now + CONTINUATION_TTL_MS,
        })
      : null
    return {
      group: groupId, state: 'found', labelKey: group.labelKey, cards: rows.map((row) => row.card), more, next,
    }
  }))

  return { seed: input.seed, groups }
}
