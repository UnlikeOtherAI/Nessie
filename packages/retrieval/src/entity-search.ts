import {
  ENTITY_SEARCH_LIMIT_DEFAULT,
  ENTITY_SEARCH_MAX_DEPTH,
  ENTITY_SEARCH_PER_KIND_DEFAULT,
  isSearchKind,
  OBJECT_KINDS,
  SEARCH_KINDS,
  type EntitySearchMode,
  type ObjectKind,
  type SearchCoverageEntry,
  type SearchKind,
} from '@nessie/schemas'

import type {
  EntitySearchGenerator,
  GeneratorOutcome,
  NotOfferedGenerator,
  SearchContinuation,
  SearchContinuationCodec,
  SearchGeneratorSet,
  SearchHit,
  SearchViewer,
} from './entity-search-types.js'
import { mergeKindPages } from './entity-search-merge.js'
import { buildLexicalTsQuery, normalizeSearchText, parseExactReferences } from './lexical-query.js'

/** The deadline for one remote authority (a mailbox provider, DeepCRM); local results never wait longer. */
export const REMOTE_SEARCH_DEADLINE_MS = 4_000
const CONTINUATION_TTL_MS = 10 * 60 * 1000

export class EntitySearchCursorError extends Error {}

export type EntitySearchRequest = {
  query: string
  mode: EntitySearchMode
  kinds?: readonly SearchKind[]
  limit?: number
  perKind?: number
  cursor?: string
}

export type SearchEntitiesInput = {
  viewer: SearchViewer
  request: EntitySearchRequest
  generators: SearchGeneratorSet
  /** The shared, coalescing query-vector cache: never throws, null on any failure. */
  embedQuery: (text: string) => Promise<number[] | null>
  embeddingModel: string | null
  continuation: SearchContinuationCodec
  remoteDeadlineMs?: number
  now?: () => number
  /** Server-side log of a generator fault; the client receives only `unavailable`. */
  onError?: (error: unknown, context: { kind: SearchKind; authority: 'local' | 'remote' }) => void
}

export type SearchEntitiesResult = {
  query: string
  mode: EntitySearchMode
  hits: SearchHit[]
  coverage: SearchCoverageEntry[]
  next: string | null
}

type KindRun =
  | { kind: SearchKind; state: 'ran'; outcome: GeneratorOutcome }
  | { kind: SearchKind; state: 'timed_out' }
  | { kind: SearchKind; state: 'unavailable'; reason?: 'search_failed' }

const isGenerator = (entry: EntitySearchGenerator | NotOfferedGenerator): entry is EntitySearchGenerator =>
  !('notOffered' in entry)

const generatorFor = (set: SearchGeneratorSet, kind: SearchKind) =>
  set[kind] as EntitySearchGenerator | NotOfferedGenerator

const isContinuation = (value: unknown): value is SearchContinuation => {
  if (!value || typeof value !== 'object') return false
  const payload = value as Record<string, unknown>
  return payload.v === 1
    && typeof payload.kind === 'string' && isSearchKind(payload.kind as ObjectKind)
    && Number.isInteger(payload.offset) && Number.isInteger(payload.perKind)
    && (payload.mode === 'lexical' || payload.mode === 'hybrid')
    && typeof payload.text === 'string' && typeof payload.organizationId === 'string'
    && typeof payload.teamId === 'string' && typeof payload.userId === 'string'
    && typeof payload.expiresAt === 'number'
}

/**
 * A set that offers only the given generators, for a caller that searches its
 * own kinds (an agent tool, an MCP tool). Every other kind is outside that
 * caller's search, and coverage says so.
 */
export const generatorSetOf = (...generators: EntitySearchGenerator[]): SearchGeneratorSet =>
  Object.fromEntries(SEARCH_KINDS.map((kind) => [
    kind,
    generators.find((generator) => generator.kind === kind) ?? { notOffered: 'outside_search' },
  ])) as unknown as SearchGeneratorSet

/** Open a continuation and hold it to the viewer and request it was issued for. */
const openContinuation = (input: SearchEntitiesInput, text: string, now: number): SearchContinuation => {
  const { cursor, kinds, mode } = input.request
  let opened: unknown
  try {
    opened = cursor ? input.continuation.open(cursor) : null
  } catch {
    throw new EntitySearchCursorError('Invalid search cursor')
  }
  if (
    !isContinuation(opened)
    || opened.expiresAt < now
    || kinds?.length !== 1 || opened.kind !== kinds[0]
    || opened.mode !== mode || opened.text !== text
    || opened.organizationId !== input.viewer.organizationId
    || opened.teamId !== input.viewer.teamId || opened.userId !== input.viewer.userId
    || opened.offset < 0 || opened.offset >= ENTITY_SEARCH_MAX_DEPTH || opened.perKind < 1
  ) throw new EntitySearchCursorError('Invalid search cursor')
  return opened
}

/**
 * Run one generator. A fault in one kind — local or remote — leaves that kind
 * `unavailable` (fail closed, no rows) without failing the other kinds; the
 * error goes only to the server's `onError` log.
 */
const runKind = async (
  generator: EntitySearchGenerator,
  request: Parameters<EntitySearchGenerator['search']>[0],
  deadlineMs: number,
  onError?: SearchEntitiesInput['onError'],
): Promise<KindRun> => {
  if (generator.authority === 'local') {
    try {
      return { kind: generator.kind, state: 'ran', outcome: await generator.search(request) }
    } catch (error) {
      onError?.(error, { kind: generator.kind, authority: 'local' })
      return { kind: generator.kind, state: 'unavailable', reason: 'search_failed' }
    }
  }
  const controller = new AbortController()
  const abortOuter = () => controller.abort()
  request.signal.addEventListener('abort', abortOuter, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<'timed_out'>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve('timed_out')
    }, deadlineMs)
  })
  try {
    const outcome = await Promise.race([generator.search({ ...request, signal: controller.signal }), deadline])
    return outcome === 'timed_out'
      ? { kind: generator.kind, state: 'timed_out' }
      : { kind: generator.kind, state: 'ran', outcome }
  } catch (error) {
    // A provider failure is the provider's, not a hidden row's: the kind is
    // omitted and said to be unavailable.
    onError?.(error, { kind: generator.kind, authority: 'remote' })
    return { kind: generator.kind, state: 'unavailable' }
  } finally {
    if (timer) clearTimeout(timer)
    request.signal.removeEventListener('abort', abortOuter)
  }
}

/**
 * The one search people and agents share. It owns no rule about any kind: it
 * fetches at most one query vector, asks each offered kind's owner for its
 * admitted hits, interleaves them, and says what was searched.
 */
export const searchEntities = async (input: SearchEntitiesInput): Promise<SearchEntitiesResult> => {
  const now = input.now?.() ?? Date.now()
  const { mode } = input.request
  const text = normalizeSearchText(input.request.query)
  const requested = new Set<SearchKind>(input.request.kinds ?? SEARCH_KINDS)
  const continuation = input.request.cursor ? openContinuation(input, text, now) : null
  const limit = input.request.limit ?? ENTITY_SEARCH_LIMIT_DEFAULT
  const perKind = continuation?.perKind
    ?? (requested.size === 1 ? limit : Math.min(input.request.perKind ?? ENTITY_SEARCH_PER_KIND_DEFAULT, limit))
  const offset = continuation?.offset ?? 0
  const take = Math.min(offset + perKind, ENTITY_SEARCH_MAX_DEPTH) + 1

  const offered = SEARCH_KINDS.flatMap((kind) => {
    const entry = generatorFor(input.generators, kind)
    return requested.has(kind) && isGenerator(entry) ? [entry] : []
  })
  const exact = parseExactReferences(text)
  const lexical = buildLexicalTsQuery(exact.remainder)
  const embedding = mode === 'hybrid' && offered.some((generator) => generator.usesQueryVector)
    ? await input.embedQuery(text)
    : null
  const outer = new AbortController()
  const runs = await Promise.all(offered.map((generator) => runKind(generator, {
    viewer: input.viewer,
    query: {
      text, lexical, mode, embedding, embeddingModel: input.embeddingModel,
      exactIds: [...exact.anyKind, ...(exact.byKind[generator.kind] ?? [])],
    },
    take,
    signal: outer.signal,
  }, input.remoteDeadlineMs ?? REMOTE_SEARCH_DEADLINE_MS, input.onError)))

  const pageHits = new Map<SearchKind, SearchHit[]>()
  const deeper = new Set<SearchKind>()
  for (const run of runs) {
    if (run.state !== 'ran' || run.outcome.state === 'not_connected') continue
    const hits = run.outcome.hits.slice(0, take)
    pageHits.set(run.kind, hits.slice(offset, offset + perKind))
    if (hits.length > offset + perKind && offset + perKind < ENTITY_SEARCH_MAX_DEPTH) deeper.add(run.kind)
  }
  const merged = mergeKindPages([...pageHits].map(([kind, hits]) => ({ kind, hits })), limit)
  const more = (kind: SearchKind) => deeper.has(kind) || merged.truncated.has(kind)

  const runByKind = new Map(runs.map((run) => [run.kind, run]))
  const coverage = OBJECT_KINDS.map((kind): SearchCoverageEntry => {
    if (!isSearchKind(kind)) return { kind, state: 'not_offered', reason: 'outside_search' }
    const entry = generatorFor(input.generators, kind)
    if (!isGenerator(entry)) return { kind, state: 'not_offered', reason: entry.notOffered }
    if (!requested.has(kind)) return { kind, state: 'not_offered', reason: 'not_requested' }
    const run = runByKind.get(kind)
    if (!run) return { kind, state: 'unavailable' }
    if (run.state === 'timed_out') return { kind, state: 'timed_out' }
    if (run.state === 'unavailable') {
      return { kind, state: 'unavailable', ...(run.reason ? { reason: run.reason } : {}) }
    }
    const outcome = run.outcome
    if (outcome.state === 'not_connected') return { kind, state: 'not_connected' }
    const sources = outcome.sources ? { sources: outcome.sources } : {}
    return outcome.state === 'partial'
      ? { kind, state: 'partial', more: more(kind), reason: outcome.reason, ...sources }
      : { kind, state: 'searched', more: more(kind), ...sources }
  })

  const single = requested.size === 1 ? [...requested][0] : undefined
  const next = single && deeper.has(single)
    ? input.continuation.seal({
        v: 1, kind: single, offset: offset + perKind, perKind, mode, text,
        organizationId: input.viewer.organizationId, teamId: input.viewer.teamId, userId: input.viewer.userId,
        expiresAt: now + CONTINUATION_TTL_MS,
      })
    : null

  return { query: text, mode, hits: merged.hits, coverage, next }
}
