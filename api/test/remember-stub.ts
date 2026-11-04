import { initialState, learningTransition, ManifestSchema, PROCEDURE_ANCHORS, RevisionSchema, type MemoryRevision } from '@remember-ninja/learning'
import { createHash, createPublicKey, generateKeyPairSync, randomUUID, sign, verify, type KeyObject } from 'node:crypto'

import type { FastifyInstance } from 'fastify'
import { rememberCanonicalJson, rememberRequestHash, type RememberConnection } from '@nessie/memory'
import {
  RememberCohortSchema, type RememberCohort, type RememberRevision, type RememberSource, type RememberSourceDecision,
} from '@nessie/schemas'

/**
 * A stand-in for remember.ninja's `/v1/learning/*` that holds Nessie to the
 * real contract: it verifies Nessie's memory context (signature, issuer,
 * audience, exact body hash), calls Nessie's source-authorize route back with
 * its own signed proof the way Remember does, verifies the signed decision and
 * enforces it — allowed revisions and sources, `admission` for an edit,
 * `mayForget` for a shared forget. Search and the card filter by the readable
 * places they are sent, before anything is returned.
 */

export const REMEMBER_ORIGIN = 'https://remember.test'
export const NESSIE_ISSUER = 'https://api.nessie.test'
const REMEMBER_KID = 'remember-test'
const TEAM_ROLES = new Set(['knowledge', 'experience', 'procedure', 'template', 'example'])

const pemPair = () => generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
})

const nessieKeys = pemPair()
const rememberKeys = pemPair()

export const testRememberConnection: RememberConnection = {
  maintenanceSubject: 'nessie-memory-maintenance',
  nessieIssuer: NESSIE_ISSUER,
  origin: REMEMBER_ORIGIN,
  signing: {
    authBaseUrl: 'https://auth.test',
    clientSecret: 'client-secret',
    configUrl: 'https://api.nessie.test/config',
    kid: 'nessie-test',
    privateKeyPem: nessieKeys.privateKey,
    sourceDomain: 'nessie.test',
  },
}

/** Remember's published key, as the callback route resolves it. */
export const rememberKeyResolver = async (kid: string): Promise<KeyObject | null> =>
  kid === REMEMBER_KID ? createPublicKey(rememberKeys.publicKey) : null

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

export const signAsRemember = (claims: Record<string, unknown>, privateKey = rememberKeys.privateKey): string => {
  const input = `${encode({ alg: 'RS256', kid: REMEMBER_KID, typ: 'JWT' })}.${encode(claims)}`
  return `${input}.${sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')}`
}

/** A different key, for proving a forged callback is refused. */
export const strangerKey = pemPair().privateKey

const verifyNessieJwt = (token: string | undefined): Record<string, unknown> => {
  const [header, payload, signature] = (token ?? '').split('.')
  if (!header || !payload || !signature) throw new Error('unsigned')
  if (!verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), nessieKeys.publicKey, Buffer.from(signature, 'base64url'))) {
    throw new Error('bad signature')
  }
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
  const seconds = Math.floor(Date.now() / 1000)
  if (claims.iss !== NESSIE_ISSUER || claims.aud !== REMEMBER_ORIGIN || typeof claims.jti !== 'string'
    || (claims.iat as number) > seconds || (claims.exp as number) <= seconds
    || (claims.exp as number) - (claims.iat as number) > 300) throw new Error('bad claims')
  return claims
}

export type StubRequest = {
  binding: Record<string, unknown> | null
  body: Record<string, unknown>
  delegation: string | null
  endpoint: string
  maintenance?: Record<string, unknown>
}

export type StubCallback = { decision: RememberSourceDecision | null; status: number }

const fail = (status: number, code: string) => new Response(
  JSON.stringify({ error: { code, message: code, retryable: status >= 500 }, status: status === 403 ? 'forbidden' : 'rejected' }),
  { headers: { 'content-type': 'application/json' }, status },
)
const ok = (data: unknown) => new Response(JSON.stringify({ data, status: 'success' }), {
  headers: { 'content-type': 'application/json' }, status: 200,
})

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

export const revisionOf = (input: {
  cardSlot?: RememberRevision['cardSlot']
  cohort: RememberCohort
  markdown: string
  recordId?: string
  role?: RememberRevision['role']
  scopeKeys: (string | undefined)[]
  state?: RememberRevision['state']
}): MemoryRevision => RevisionSchema.parse({
  applicability: 'When it applies.',
  execution: ['procedure', 'template', 'example'].includes(input.role ?? '') ? 'untested' : 'not_required',
  bundleHash: sha256(input.markdown), approvalRef: null,
  canonicalHash: sha256(input.markdown),
  ...(input.cardSlot ? { cardSlot: input.cardSlot } : {}),
  cohort: input.cohort,
  createdAt: Date.now(),
  descriptor: input.markdown.slice(0, 60),
  evidence: input.scopeKeys.map((scopeKey, index): RememberRevision['evidence'][number] => ({
    relation: 'supports',
    source: {
      epoch: 1, id: randomUUID(), kind: 'message', revision: '1', rootId: `root-${index}`,
      ...(scopeKey ? { scopeKey } : {}),
    },
  })),
  manifest: null,
  markdown: input.markdown,
  parentRevisionId: null,
  recordId: input.recordId ?? randomUUID(),
  revalidateAfter: null,
  revisionId: randomUUID(),
  risk: 'read_only',
  role: input.role ?? 'knowledge',
  state: input.state ?? 'active',
  support: 'supported',
  teamId: input.cohort.teamId,
})

export const createRememberStub = (input: {
  app: () => FastifyInstance
  /**
   * Search returns every memory whatever team or places it is asked for: a
   * misbehaving memory service. (The card stays keyed by team: its entries
   * carry no cohort for Nessie to check again.)
   */
  leak?: boolean
}) => {
  const revisions: RememberRevision[] = []
  const forgotten = new Set<string>()
  const fences = new Set<string>()
  const fenceKey = (body: Record<string, unknown>) =>
    rememberCanonicalJson({ cohort: body.cohort, epoch: body.epoch, reviewId: body.reviewId, window: body.window })
  const requests: StubRequest[] = []
  const callbacks: StubCallback[] = []

  const latest = () => {
    const byRecord = new Map<string, RememberRevision>()
    for (const revision of revisions) if (!forgotten.has(revision.recordId)) byRecord.set(revision.recordId, revision)
    return [...byRecord.values()]
  }
  const readableIn = (revision: RememberRevision, keys: readonly string[]) =>
    revision.evidence.length > 0
    && revision.evidence.every((e) => e.source.scopeKey && keys.includes(e.source.scopeKey))

  const callback = async (binding: Record<string, unknown>, request: {
    cohort: RememberCohort | null; processorId: string | null
    revisionSources: { cohort: RememberCohort; revisionId: string; sources: RememberSource[] }[]
    sources: RememberSource[]
  }): Promise<StubCallback> => {
    const body = { binding, ...request }
    const requestHash = rememberRequestHash(body)
    const seconds = Math.floor(Date.now() / 1000)
    const proof = signAsRemember({
      aud: NESSIE_ISSUER, exp: seconds + 30, iat: seconds, iss: REMEMBER_ORIGIN, jti: randomUUID(),
      requestHash, sub: binding.subject,
    })
    const response = await input.app().inject({
      headers: { 'x-remember-source-request': proof },
      method: 'POST',
      payload: { ...body, requestHash },
      url: '/api/internal/remember/source-authorize',
    })
    if (response.statusCode !== 200) {
      const result = { decision: null, status: response.statusCode }
      callbacks.push(result)
      return result
    }
    const claims = verifyNessieJwt((response.json() as { decisionToken: string }).decisionToken)
    const decision = claims.decision as RememberSourceDecision
    if (claims.sub !== binding.subject || rememberCanonicalJson(decision.binding) !== rememberCanonicalJson(binding)
      || decision.requestHash !== requestHash || decision.expiresAt > (claims.exp as number)
      || decision.expiresAt - decision.checkedAt > 60) throw new Error('decision does not match the request')
    const result = { decision, status: 200 }
    callbacks.push(result)
    return result
  }

  const fetchImpl = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const target = new URL(String(url))
    const endpoint = target.pathname.replace('/v1/learning/', '')
    const headers = new Headers(init?.headers)
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    const bodyHash = rememberRequestHash({ body, endpoint })
    if (endpoint === 'fence') {
      let claims: Record<string, unknown>
      try {
        claims = verifyNessieJwt(headers.get('x-nessie-memory-maintenance') ?? undefined)
      } catch {
        return fail(403, 'learning_maintenance_denied')
      }
      const parsedCohort = RememberCohortSchema.safeParse(body.cohort)
      if (!parsedCohort.success) return fail(403, 'learning_maintenance_denied')
      const cohort = parsedCohort.data
      if (claims.bodyHash !== bodyHash || claims.sub !== 'nessie-memory-maintenance'
        || claims.eventId !== `${body.reviewId}:${body.epoch}:fence` || claims.scope !== 'memory.maintain'
        || !cohort?.teamId || claims.teamId !== cohort.teamId || claims.organizationId !== cohort.organizationId
        || claims.endpoint !== endpoint) {
        return fail(403, 'learning_maintenance_denied')
      }
      requests.push({ binding: null, body, delegation: null, endpoint, maintenance: claims })
      fences.add(fenceKey(body))
      return ok({ acknowledged: true })
    }
    let binding: Record<string, unknown>
    try {
      binding = verifyNessieJwt(headers.get('x-nessie-memory-context') ?? undefined).binding as Record<string, unknown>
    } catch {
      return fail(403, 'learning_authority_denied')
    }
    const delegation = headers.get('x-uoa-delegation')
    requests.push({ binding, body, delegation, endpoint })
    const operation = ['admit', 'forget', 'activate', 'suspend', 'writeHealth'].includes(endpoint) ? 'memory.write' : 'memory.read'
    if (binding.bodyHash !== bodyHash || binding.operation !== operation || delegation !== `uoa.${operation}`) {
      return fail(403, 'learning_authority_denied')
    }
    const inTeam = (revision: RememberRevision) => input.leak
      || (revision.cohort.organizationId === binding.organizationId && revision.cohort.teamId === binding.teamId)
    switch (endpoint) {
      case 'health':
      case 'writeHealth': {
        const result = await callback(binding, { cohort: null, processorId: null, revisionSources: [], sources: [] })
        return result.decision ? ok({ acknowledged: true }) : fail(result.status, 'source_authority_denied')
      }
      case 'discover': {
        const keys = (body.filters as { scopeKeys: string[] }).scopeKeys
        const found = latest().filter((revision) => inTeam(revision)
          && (!body.scope || revision.cohort.scope === body.scope)
          && (input.leak || revision.cohort.scope === 'shared' || revision.cohort.subject === binding.subject)
          && (input.leak || revision.cohort.scope === 'personal' || revision.cohort.agentId === binding.agentId
            || TEAM_ROLES.has(revision.role))
          && (input.leak || readableIn(revision, keys))
          && (!body.query || revision.markdown.toLowerCase().includes(String(body.query).toLowerCase())))
        return ok({
          descriptors: found.slice(Number(body.offset ?? 0), Number(body.offset ?? 0) + Number(body.limit ?? 25))
            .map((revision) => ({
            applicability: revision.applicability, bundleHash: revision.bundleHash, canonicalHash: revision.canonicalHash,
            cohort: revision.cohort, descriptor: revision.descriptor, estimatedTokens: 10, estimatedBytes: 40, execution: 'not_required',
            recordId: revision.recordId, revisionId: revision.revisionId, risk: revision.risk, role: revision.role,
            state: revision.state, support: revision.support, teamId: revision.teamId,
          })),
          nextOffset: Number(body.offset ?? 0) + Number(body.limit ?? 25) < found.length
            ? Number(body.offset ?? 0) + Number(body.limit ?? 25) : null,
          retrieval: { mode: body.query ? 'lexical' : 'list', queryProfile: null, queryVector: 'not_requested' },
        })
      }
      case 'card': {
        const keys = (body.filters as { scopeKeys: string[] }).scopeKeys
        const mine = latest().filter((revision) => revision.cohort.organizationId === binding.organizationId
          && revision.cohort.teamId === binding.teamId && revision.cohort.scope === 'personal'
          && revision.state === 'active' && ['preference', 'constraint'].includes(revision.role)
          && revision.cohort.subject === binding.subject
          && (revision.cohort.agentId === null || revision.cohort.agentId === binding.agentId))
        const entry = (revision: RememberRevision) => ({
          agentSpecific: revision.cohort.agentId !== null, recordId: revision.recordId, revisionId: revision.revisionId,
          role: revision.role, slot: revision.cardSlot ?? null, sources: revision.evidence.map((e) => e.source),
          text: revision.markdown,
        })
        return ok({
          entries: mine.filter((r) => !r.cardSlot && readableIn(r, keys)).map(entry),
          omitted: 0,
          revision: sha256(JSON.stringify(mine.map((r) => r.revisionId))),
          slots: mine.filter((r) => r.cardSlot).map(entry),
          status: 'current',
        })
      }
      case 'materialise': {
        const revision = revisions.find((value) =>
          value.revisionId === body.revisionId && !forgotten.has(value.recordId))
        if (!revision) return ok({ reason: 'access_denied', status: 'not_materialised' })
        const result = await callback(binding, {
          cohort: null, processorId: null,
          revisionSources: [{
            cohort: revision.cohort, revisionId: revision.revisionId, sources: revision.evidence.map((e) => e.source),
          }],
          sources: [],
        })
        if (!result.decision) return fail(result.status, 'source_authority_denied')
        if (!result.decision.allowedRevisionIds.includes(revision.revisionId)) return fail(403, 'source_denied')
        return ok({ dependencies: [], estimatedTokens: 10, estimatedBytes: Buffer.byteLength(JSON.stringify(revision)),
          revision, sourceGraph: [{ revisionId: revision.revisionId, cohort: revision.cohort,
            sources: revision.evidence.map(evidence => evidence.source) }], status: 'materialised' })
      }
      case 'admit': {
        if (!fences.has(fenceKey(body))) return fail(409, 'admission_fence_lost')
        const proposal = body.proposal as Record<string, unknown> & {
          cardSlot?: RememberRevision['cardSlot']
          evidence: RememberRevision['evidence']
          markdown: string
          recordId: string
          role: RememberRevision['role']
        }
        const base = revisions.find((value) => value.revisionId === proposal.expectedRevisionId)
        const sources = [...(body.sources as RememberRevision['evidence']), ...proposal.evidence].map((e) => e.source)
        const result = await callback(binding, {
          cohort: body.cohort as RememberCohort, processorId: 'jina',
          revisionSources: base
            ? [{ cohort: base.cohort, revisionId: base.revisionId, sources: base.evidence.map((e) => e.source) }]
            : [],
          sources,
        })
        if (!result.decision) return fail(result.status, 'source_authority_denied')
        const allowed = new Set(result.decision.allowedSources.map((s) => rememberCanonicalJson(s)))
        const authority = result.decision.admission
        if (sources.some((s) => !allowed.has(rememberCanonicalJson(s)))
          || (base && !result.decision.allowedRevisionIds.includes(base.revisionId))) return fail(403, 'source_denied')
        if (!authority?.mayEdit || authority.markdownHash !== sha256(proposal.markdown)
          || authority.role !== proposal.role || authority.risk !== proposal.risk) return fail(403, 'revision_not_authorized')
        if (!result.decision.mayProcess) return fail(403, 'processor_not_consented')
        const manifest = ManifestSchema.safeParse(proposal.manifest)
        const completeManifest = manifest.success
          && manifest.data.applicabilityHash === sha256(String(proposal.applicability))
          && PROCEDURE_ANCHORS.every(anchor => manifest.data.requiredSections.includes(anchor))
        // A new record is the one the proposal names, learned from what it cites.
        const draft: RememberRevision = {
          ...(base ?? {
            ...revisionOf({
              cardSlot: proposal.cardSlot, cohort: body.cohort as RememberCohort, markdown: proposal.markdown,
              recordId: proposal.recordId, role: proposal.role, scopeKeys: [],
            }),
            evidence: proposal.evidence,
          }),
          bundleHash: sha256(proposal.markdown), canonicalHash: sha256(proposal.markdown), createdAt: Date.now(), markdown: proposal.markdown,
          parentRevisionId: base?.revisionId ?? null, revisionId: randomUUID(),
          state: initialState({ scope: (body.cohort as RememberCohort).scope,
            role: proposal.role, risk: authority.risk, support: authority.support,
            hasManifest: proposal.manifest != null, completeManifest,
            explicitSubjectInstruction: authority.explicitSubjectInstruction, mayActivate: authority.mayActivate }),
          support: authority.support,
        }
        revisions.push(draft)
        return ok({
          committedAt: Date.now(), contiguousThrough: 1, disposition: 'committed', epoch: body.epoch,
          idempotencyKey: body.idempotencyKey, reviewId: body.reviewId, revisionId: draft.revisionId,
          window: body.window,
        })
      }
      case 'activate':
      case 'suspend': {
        const revision = revisions.find(value => value.revisionId === body.revisionId && inTeam(value))
        if (!revision || forgotten.has(revision.recordId)) return fail(403, 'memory_unavailable')
        const result = await callback(binding, { cohort: revision.cohort, processorId: null, sources: [],
          revisionSources: [{ cohort: revision.cohort, revisionId: revision.revisionId,
            sources: revision.evidence.map(evidence => evidence.source) }] })
        const authority = result.decision?.admission
        if (!result.decision?.allowedRevisionIds.includes(revision.revisionId) || !authority?.mayActivate
          || authority.markdownHash !== revision.canonicalHash || authority.role !== revision.role
          || authority.risk !== revision.risk) return fail(403, 'revision_not_authorized')
        if (endpoint === 'activate' && body.bundleHash !== revision.bundleHash) return fail(409, 'bundle_changed')
        const next = learningTransition({ state: revision.state, reason: revision.stateReason ?? null,
          role: revision.role, risk: revision.risk, passedRunIds: [] },
        { type: 'person', reliable: endpoint === 'activate' })
        if (endpoint === 'activate' && next.state !== 'active') return fail(409, 'trial_required')
        Object.assign(revision, { state: next.state, stateReason: next.reason,
          stateAt: Math.max(Date.now(), (revision.stateAt ?? revision.createdAt) + 1) })
        return ok({ acknowledged: true, revisionId: revision.revisionId, state: revision.state,
          stateReason: revision.stateReason })
      }
      case 'forget': {
        const record = latest().find((value) => value.recordId === body.recordId)
        if (!record) return fail(403, 'memory_unavailable')
        const result = await callback(binding, {
          cohort: record.cohort, processorId: null, revisionSources: [], sources: [],
        })
        if (!result.decision) return fail(result.status, 'source_authority_denied')
        if (record.cohort.scope === 'shared' && !result.decision.mayForget) return fail(403, 'forget_denied')
        forgotten.add(record.recordId)
        return ok({ acknowledged: true })
      }
      default:
        return fail(404, 'learning_route_not_found')
    }
  }

  return {
    add: (revision: RememberRevision) => { revisions.push(revision); return revision },
    callbacks,
    fetch: fetchImpl as typeof fetch,
    forgotten,
    requests,
    revisions,
  }
}
