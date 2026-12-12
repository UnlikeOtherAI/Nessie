import { createHash, randomUUID } from 'node:crypto'

import {
  LEARNING_MAINTENANCE_SUBJECT, LearningTokenTypes, learningSecretKey, verifyLearningToken, type LearningTokenType,
} from '@remember-ninja/learning'
import {
  createRememberClient, rememberCanonicalJson, rememberRequestHash, type RememberConnection,
} from '@nessie/memory'
import { RememberCohortSchema, type RememberCohort, type RememberState } from '@nessie/schemas'

import { createLearnedMemoryService } from '../../src/run/learned-memory.js'

/**
 * A stand-in for remember.ninja's `/v1/learning/*` for the worker's learned
 * recall and admission: it verifies every request with the secret the two
 * services share, checks a human request's signed binding names the exact
 * body and operation, keeps what is admitted (only behind a fence), and
 * answers the card and discover by the
 * places it is sent — unless told to leak, the misbehaving service Nessie must
 * still hold to the room's gate and its team boundary.
 */

export type StandInMemory = {
  state?: RememberState
  bundleHash: string
  cardSlot: string | null
  cohort: RememberCohort
  markdown: string
  recordId: string
  revisionId: string
  role: string
  scopeKeys: string[]
}

export type StandInRequest = {
  binding: Record<string, unknown> | null
  maintenance?: Record<string, unknown>
  body: Record<string, unknown>
  endpoint: string
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

export const standInConnection: RememberConnection = {
  key: learningSecretKey('the-secret-nessie-and-the-memory-service-share'),
  nessieIssuer: 'https://api.nessie.test',
  origin: 'https://remember.test',
}

/** What the service accepts of Nessie's: the shared secret, the one purpose, this issuer and audience. */
const verified = (token: string | null, type: LearningTokenType): Record<string, unknown> | null => {
  try {
    return verifyLearningToken(standInConnection.key, token, {
      audience: standInConnection.origin, issuer: standInConnection.nessieIssuer, maxLifetimeSeconds: 300, type,
    })
  } catch {
    // An unsigned, forged or mistyped token grants nothing.
    return null
  }
}

const envelope = (status: number, payload: unknown): Response => new Response(JSON.stringify(payload), {
  headers: { 'content-type': 'application/json' }, status,
})

export const createRememberStandIn = (options: {
  budgetMs?: number
  /** Milliseconds every answer takes: a slow service. */
  delayMs?: number
  /**
   * How admissions fail, while they should: `true` as an outage,
   * `'not_paired'` as a service that does not hold this Nessie's secret, and
   * `'refused'` as a refusal of the memory itself.
   */
  failAdmit?: () => boolean | 'not_paired' | 'refused'
  leak?: boolean
  /** Exercise the real client's unchanged-card branch and a scoped transport refusal. */
  revalidateCards?: boolean
  unavailableTo?: (subject: unknown) => boolean
} = {}) => {
  const memories: StandInMemory[] = []
  const requests: StandInRequest[] = []
  const fences = new Set<string>()
  const fenceKey = (body: Record<string, unknown>) =>
    rememberCanonicalJson({ cohort: body.cohort, epoch: body.epoch, reviewId: body.reviewId, window: body.window })
  const readableIn = (memory: StandInMemory, places: readonly string[]) =>
    memory.scopeKeys.length > 0 && memory.scopeKeys.every((key) => places.includes(key))

  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs))
    const endpoint = new URL(url).pathname.replace('/v1/learning/', '')
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    const headers = new Headers(init.headers)
    if (endpoint === 'fence') {
      const claims = verified(headers.get('x-nessie-memory-maintenance'), LearningTokenTypes.maintenance)
      const parsedCohort = RememberCohortSchema.safeParse(body.cohort)
      if (!parsedCohort.success) {
        return envelope(403, { error: { code: 'learning_maintenance_denied' }, status: 'forbidden' })
      }
      const cohort = parsedCohort.data
      if (!claims || !cohort?.teamId || claims.teamId !== cohort.teamId
        || claims.organizationId !== cohort.organizationId || claims.endpoint !== endpoint
        || claims.bodyHash !== rememberRequestHash({ body, endpoint })
        || claims.sub !== LEARNING_MAINTENANCE_SUBJECT || claims.scope !== 'memory.maintain'
        || claims.eventId !== `${body.reviewId}:${body.epoch}:fence`) {
        return envelope(403, { error: { code: 'learning_maintenance_denied' }, status: 'forbidden' })
      }
      requests.push({ binding: null, body, endpoint, maintenance: claims })
      fences.add(fenceKey(body))
      return envelope(200, { data: { acknowledged: true }, status: 'success' })
    }
    const binding = verified(headers.get('x-nessie-memory-context'), LearningTokenTypes.context)
      ?.binding as Record<string, unknown> | undefined
    const operation = ['admit', 'forget', 'use', 'activate', 'suspend', 'writeHealth'].includes(endpoint) ? 'memory.write' : 'memory.read'
    if (!binding || binding.bodyHash !== rememberRequestHash({ body, endpoint }) || binding.operation !== operation) {
      return envelope(403, { error: { code: 'learning_authority_denied' }, status: 'forbidden' })
    }
    requests.push({ binding, body, endpoint })
    if ((endpoint === 'card' || endpoint === 'discover') && options.unavailableTo?.(binding.subject)) {
      return envelope(503, { error: { code: 'unavailable' }, status: 'error' })
    }
    const places = ((body.filters as { scopeKeys?: string[] } | undefined)?.scopeKeys) ?? []
    const inTeam = (memory: StandInMemory) => options.leak
      || (memory.cohort.organizationId === binding.organizationId && memory.cohort.teamId === binding.teamId
        && (memory.cohort.scope === 'shared' || memory.cohort.subject === binding.subject))
    switch (endpoint) {
      case 'card': {
        const mine = memories.filter((memory) => memory.cohort.scope === 'personal'
          && memory.cohort.subject === binding.subject && memory.cohort.teamId === binding.teamId
          && ['preference', 'constraint'].includes(memory.role))
        const entry = (memory: StandInMemory) => ({
          agentSpecific: memory.cohort.agentId !== null, recordId: memory.recordId, revisionId: memory.revisionId,
          role: memory.role, slot: memory.cardSlot,
          sources: memory.scopeKeys.map((scopeKey) => ({
            epoch: 1, id: randomUUID(), kind: 'message', revision: '1', rootId: 'root', scopeKey,
          })),
          text: memory.markdown,
        })
        const revision = sha256(mine.map((memory) => memory.revisionId).join(','))
        if (options.revalidateCards && body.revision === revision) {
          return envelope(200, { data: { status: 'unchanged', revision }, status: 'success' })
        }
        return envelope(200, {
          data: {
            entries: mine.filter((memory) => !memory.cardSlot && (options.leak || readableIn(memory, places)))
              .map(entry),
            omitted: 0,
            revision,
            slots: mine.filter((memory) => memory.cardSlot).map(entry),
            status: 'current',
          },
          status: 'success',
        })
      }
      case 'discover': {
        const found = memories.filter((memory) => inTeam(memory) && (options.leak || readableIn(memory, places)))
        return envelope(200, {
          data: {
            descriptors: found.map((memory) => ({
              applicability: 'When it applies.', bundleHash: memory.bundleHash, cohort: memory.cohort,
              descriptor: memory.markdown, recordId: memory.recordId, revisionId: memory.revisionId, role: memory.role,
              state: memory.state ?? 'active', teamId: memory.cohort.teamId,
            })),
            nextOffset: null,
            retrieval: { mode: 'hybrid', queryProfile: null, queryVector: body.queryVector ? 'supplied' : 'computed' },
          },
          status: 'success',
        })
      }
      case 'admit': {
        const failure = options.failAdmit?.()
        if (failure === 'not_paired') return envelope(403, { error: { code: 'learning_authority_denied' }, status: 'forbidden' })
        if (failure === 'refused') return envelope(403, { error: { code: 'revision_not_authorized' }, status: 'forbidden' })
        if (failure) return envelope(503, { error: { code: 'unavailable' }, status: 'error' })
        if (!fences.has(fenceKey(body))) {
          return envelope(409, { error: { code: 'admission_fence_lost' }, status: 'rejected' })
        }
        const proposal = body.proposal as {
          cardSlot?: string
          evidence: { source: { scopeKey?: string } }[]
          markdown: string
          recordId: string
          role: string
        }
        const memory: StandInMemory = {
          bundleHash: sha256(proposal.markdown),
          cardSlot: proposal.cardSlot ?? null,
          cohort: body.cohort as RememberCohort,
          markdown: proposal.markdown,
          recordId: proposal.recordId,
          revisionId: randomUUID(),
          role: proposal.role,
          scopeKeys: proposal.evidence.flatMap((item) => item.source.scopeKey ? [item.source.scopeKey] : []),
        }
        memories.push(memory)
        return envelope(200, { data: { disposition: 'committed', revisionId: memory.revisionId }, status: 'success' })
      }
      case 'materialise': {
        const memory = memories.find(item => item.revisionId === body.revisionId && inTeam(item))
        if (!memory) return envelope(200, { data: { status: 'not_materialised', reason: 'access_denied' }, status: 'success' })
        const sources = memory.scopeKeys.map(scopeKey => ({ epoch: 1, id: 'source', kind: 'message',
          revision: '1', rootId: 'root', scopeKey }))
        const revision = { ...memory, state: memory.state ?? 'active', applicability: 'When it applies.',
          canonicalHash: sha256(memory.markdown), parentRevisionId: null, teamId: memory.cohort.teamId,
          support: 'unverified', execution: 'untested', risk: 'read_only', descriptor: memory.markdown.slice(0, 200),
          manifest: null, evidence: sources.map(source => ({ source, relation: 'supports' })),
          createdAt: 1, revalidateAfter: null, approvalRef: null, stateReason: null, stateAt: 1 }
        // Only the actual shared wire fields are returned.
        const { scopeKeys: _keys, ...wireRevision } = revision
        return envelope(200, { data: { status: 'materialised', revision: wireRevision, dependencies: [],
          sourceGraph: [{ revisionId: memory.revisionId, cohort: memory.cohort, sources }],
          estimatedBytes: memory.markdown.length, estimatedTokens: Math.ceil(memory.markdown.length / 4) }, status: 'success' })
      }
      case 'use': {
        const memory = memories.find(item => item.revisionId === body.revisionId && inTeam(item))
        return envelope(200, { data: { acknowledged: true, revisionId: body.revisionId,
          state: memory?.state ?? 'active', stateReason: null }, status: 'success' })
      }
      default:
        return envelope(404, { error: { code: 'learning_route_not_found' }, status: 'rejected' })
    }
  }

  const service = createLearnedMemoryService(
    createRememberClient({ connection: standInConnection, fetch }),
    options.budgetMs ?? 5_000,
  )
  return {
    /** A memory already held; admitted from a Nessie thought when its record names one. */
    add: (memory: Omit<StandInMemory, 'bundleHash' | 'recordId' | 'revisionId'> & { recordId?: string }) => {
      const stored = {
        ...memory,
        bundleHash: sha256(memory.markdown),
        recordId: memory.recordId ?? randomUUID(),
        revisionId: randomUUID(),
      }
      memories.push(stored)
      return stored
    },
    memories,
    requests,
    fetch,
    service,
  }
}
