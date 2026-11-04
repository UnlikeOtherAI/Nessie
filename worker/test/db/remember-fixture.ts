import { createHash, generateKeyPairSync, randomUUID, verify } from 'node:crypto'

import {
  createRememberClient, rememberCanonicalJson, rememberRequestHash, type RememberConnection,
} from '@nessie/memory'
import type { UoaDelegatedIdentityService } from '@nessie/runtime'
import { RememberCohortSchema, type RememberCohort, type RememberState } from '@nessie/schemas'

import { createLearnedMemoryService } from '../../src/run/learned-memory.js'

/**
 * A stand-in for remember.ninja's `/v1/learning/*` for the worker's learned
 * recall and admission: it checks every human request's signed binding names
 * the exact body and carries the one operation's delegation, keeps what is
 * admitted (only behind a fence), and answers the card and discover by the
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

const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
})

export const standInConnection: RememberConnection = {
  maintenanceSubject: 'nessie-memory-maintenance',
  nessieIssuer: 'https://api.nessie.test',
  origin: 'https://remember.test',
  signing: {
    authBaseUrl: 'https://auth.test',
    clientSecret: 'client-secret',
    configUrl: 'https://api.nessie.test/config',
    kid: 'nessie-test',
    privateKeyPem: keys.privateKey,
    sourceDomain: 'nessie.test',
  },
}

/** The person's delegation for exactly the one operation, as UOA would exchange it. */
const delegation = {
  requestHeaders: async (_attribution: unknown, options: { delegationScope: string }) =>
    ({ 'X-UOA-Delegation': `uoa.${options.delegationScope}` }),
} as unknown as UoaDelegatedIdentityService

const envelope = (status: number, payload: unknown): Response => new Response(JSON.stringify(payload), {
  headers: { 'content-type': 'application/json' }, status,
})

export const createRememberStandIn = (options: {
  budgetMs?: number
  /** Milliseconds every answer takes: a slow service. */
  delayMs?: number
  /** True while admissions should fail as an outage. */
  failAdmit?: () => boolean
  leak?: boolean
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
      const [header, payload, signature] = (headers.get('x-nessie-memory-maintenance') ?? '').split('.')
      let claims: Record<string, unknown> | null = null
      try {
        if (header && payload && signature
          && verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), keys.publicKey,
            Buffer.from(signature, 'base64url'))) {
          claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
        }
      } catch { /* A malformed or unsigned request grants no fence. */ }
      const parsedCohort = RememberCohortSchema.safeParse(body.cohort)
      if (!parsedCohort.success) {
        return envelope(403, { error: { code: 'learning_maintenance_denied' }, status: 'forbidden' })
      }
      const cohort = parsedCohort.data
      const seconds = Math.floor(Date.now() / 1000)
      if (!claims || !cohort?.teamId || claims.teamId !== cohort.teamId
        || claims.organizationId !== cohort.organizationId || claims.endpoint !== endpoint
        || claims.bodyHash !== rememberRequestHash({ body, endpoint })
        || claims.sub !== standInConnection.maintenanceSubject || claims.scope !== 'memory.maintain'
        || claims.iss !== standInConnection.nessieIssuer || claims.aud !== standInConnection.origin
        || claims.eventId !== `${body.reviewId}:${body.epoch}:fence` || typeof claims.jti !== 'string'
        || typeof claims.iat !== 'number' || typeof claims.exp !== 'number'
        || claims.iat > seconds || claims.exp <= seconds || claims.exp - claims.iat > 300) {
        return envelope(403, { error: { code: 'learning_maintenance_denied' }, status: 'forbidden' })
      }
      requests.push({ binding: null, body, endpoint, maintenance: claims })
      fences.add(fenceKey(body))
      return envelope(200, { data: { acknowledged: true }, status: 'success' })
    }
    const token = headers.get('x-nessie-memory-context') ?? ''
    const binding = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8') || '{}')
      .binding as Record<string, unknown> | undefined
    const operation = ['admit', 'forget', 'use', 'activate', 'suspend', 'writeHealth'].includes(endpoint) ? 'memory.write' : 'memory.read'
    if (!binding || binding.bodyHash !== rememberRequestHash({ body, endpoint }) || binding.operation !== operation
      || headers.get('x-uoa-delegation') !== `uoa.${operation}`) {
      return envelope(403, { error: { code: 'learning_authority_denied' }, status: 'forbidden' })
    }
    requests.push({ binding, body, endpoint })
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
        return envelope(200, {
          data: {
            entries: mine.filter((memory) => !memory.cardSlot && (options.leak || readableIn(memory, places)))
              .map(entry),
            omitted: 0,
            revision: sha256(mine.map((memory) => memory.revisionId).join(',')),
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
        if (options.failAdmit?.()) return envelope(503, { error: { code: 'unavailable' }, status: 'error' })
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
    createRememberClient({ connection: standInConnection, delegation, fetch }),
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
