import { randomUUID } from 'node:crypto'
import {
  LEARNING_MAINTENANCE_SUBJECT,
  LearningEndpoints,
  LearningTokenTypes,
  signLearningToken,
} from '@remember-ninja/learning'

import { safeFetch } from '@nessie/runtime/url-safety'
import {
  RememberAckSchema,
  RememberBindingSchema,
  RememberCardOutputSchema,
  RememberCohortSchema,
  RememberDiscoverOutputSchema,
  RememberReceiptSchema,
  type AuthorizedActionContext,
  type MemoryConnectionFailure,
  type RememberCohort,
} from '@nessie/schemas'

import type { RememberConnection } from './connection.js'
import { rememberRequestHash } from './hash.js'
import { postRememberPipe } from './local-pipe.js'

/**
 * The `/v1/learning/*` endpoints the Memories view and its connection check
 * use, with the delegated operation each one needs and the shape it answers.
 * Nothing else of Remember's contract is called from Nessie.
 */
type EndpointOutputs = {
  activate: typeof LearningEndpoints.activate.output
  suspend: typeof LearningEndpoints.suspend.output
  admit: typeof RememberReceiptSchema
  card: typeof RememberCardOutputSchema
  discover: typeof RememberDiscoverOutputSchema
  fence: typeof RememberAckSchema
  forget: typeof RememberAckSchema
  health: typeof RememberAckSchema
  materialise: typeof LearningEndpoints.materialise.output
  use: typeof LearningEndpoints.use.output
  writeHealth: typeof RememberAckSchema
}
const ENDPOINTS: { [K in keyof EndpointOutputs]: {
  operation: 'memory.read' | 'memory.write' | 'memory.maintain'; output: EndpointOutputs[K]
} } = {
  activate: { operation: 'memory.write', output: LearningEndpoints.activate.output },
  suspend: { operation: 'memory.write', output: LearningEndpoints.suspend.output },
  admit: { operation: 'memory.write', output: RememberReceiptSchema },
  card: { operation: 'memory.read', output: RememberCardOutputSchema },
  discover: { operation: 'memory.read', output: RememberDiscoverOutputSchema },
  fence: { operation: 'memory.maintain', output: RememberAckSchema },
  forget: { operation: 'memory.write', output: RememberAckSchema },
  health: { operation: 'memory.read', output: RememberAckSchema },
  materialise: { operation: 'memory.read', output: LearningEndpoints.materialise.output },
  /** What a run loaded and chose of a memory, for its ranking. */
  use: { operation: 'memory.write', output: LearningEndpoints.use.output },
  writeHealth: { operation: 'memory.write', output: RememberAckSchema },
} as const

export type RememberEndpoint = keyof typeof ENDPOINTS
export type RememberHumanEndpoint = Exclude<RememberEndpoint, 'fence'>
type Output<K extends RememberEndpoint> = ReturnType<(typeof ENDPOINTS)[K]['output']['parse']>

/** Seconds a signed token may already be old when it arrives: Remember refuses one issued in its future. */
const CLOCK_SKEW_SECONDS = 5
const TOKEN_TTL_SECONDS = 30
const REQUEST_TIMEOUT_MS = 10_000

/**
 * A request that did not succeed, with what it means for the person: the
 * Check connection page and every Memories error say this, never "empty".
 */
export class RememberRequestError extends Error {
  constructor(
    readonly failure: MemoryConnectionFailure,
    readonly code: string,
    readonly status: number | null = null,
  ) {
    super(`Memory service request failed: ${code}`)
    this.name = 'RememberRequestError'
  }
}

/** The live person a human request is made as, for one agent's memories. */
export type RememberPerson = {
  actor: AuthorizedActionContext
  agentId: string
  destinationId: string
  /**
   * Names the one write this request carries (`memoryEditGrant`,
   * `memoryForgetGrant`, `memoryLearnGrant`), so the source check can answer
   * for exactly it; a fresh opaque id otherwise.
   */
  grantId?: string
  /** The run a request is made from, when it is a run's (learned recall and admission). */
  runId?: string
}

/** The source check answers `admission` for this edit, and nothing else. */
export const memoryEditGrant = (input: { markdownHash: string; risk: string; role: string }): string =>
  `edit.${input.markdownHash}.${input.role}.${input.risk}.${randomUUID()}`

/** A person's exact reliability decision is separate from correcting a draft or admitting run evidence. */
export const memoryReliabilityGrant = (input: { markdownHash: string; risk: string; role: string }): string =>
  `reliability.${input.markdownHash}.${input.role}.${input.risk}.${randomUUID()}`

/** The source check answers `mayForget` for this request. */
export const memoryForgetGrant = (): string => `forget.${randomUUID()}`

/**
 * The source check answers `admission` for this one learned memory: what a
 * run learned, admitted as the person who asked, for exactly this text.
 */
export const memoryLearnGrant = (input: { markdownHash: string; risk: string; role: string }): string =>
  `learn.${input.markdownHash}.${input.role}.${input.risk}.${randomUUID()}`

export type MemoryGrantIntent =
  | { kind: 'edit'; markdownHash: string; risk: string; role: string }
  | { kind: 'learn'; markdownHash: string; risk: string; role: string }
  | { kind: 'reliability'; markdownHash: string; risk: string; role: string }
  | { kind: 'forget' }
  | { kind: 'read' }
  /** The pairing check: Nessie asking as itself. It is answered with a decision that allows nothing. */
  | { kind: 'probe' }

/** The existing opaque grant carries the exact original custody reference through callbacks. */
export const memoryGrantOriginalCredential = (grantId: string): string | null =>
  /\.uoa\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(grantId)?.[1] ?? null

export const parseMemoryGrant = (boundGrantId: string): MemoryGrantIntent => {
  const original = memoryGrantOriginalCredential(boundGrantId)
  const grantId = original ? boundGrantId.slice(0, -('.uoa.'.length + original.length)) : boundGrantId
  const write = /^(edit|learn|reliability)\.([a-f0-9]{64})\.([a-z_]+)\.([a-z_]+)\.[0-9a-f-]{36}$/.exec(grantId)
  if (write) {
    return { kind: write[1] as 'edit' | 'learn' | 'reliability', markdownHash: write[2]!, risk: write[4]!, role: write[3]! }
  }
  if (/^forget\.[0-9a-f-]{36}$/.test(grantId)) return { kind: 'forget' }
  // A probe names no person, so it carries no original credential either.
  if (!original && /^probe\.[0-9a-f-]{36}$/.test(grantId)) return { kind: 'probe' }
  return { kind: 'read' }
}

/**
 * Answers that say the two services are not paired, whoever is asking and
 * whatever they asked for: the memory service is not switched on, or it does
 * not hold this Nessie's secret and origins. An operator's fault to fix, never
 * a verdict on one memory.
 */
const NOT_PAIRED_CODES = new Set([
  'learning_setup_required',
  'learning_authority_denied',
  'learning_maintenance_denied',
])

const responseFailure = (status: number, code: string): MemoryConnectionFailure =>
  NOT_PAIRED_CODES.has(code) ? 'not_paired' : status >= 500 ? 'unavailable' : 'refused'

/**
 * The subject of the pairing check: Nessie asking as itself, for no person.
 * The source check answers it with a decision that allows nothing
 * (`decideMemorySources`), so the check reads and writes no memory.
 */
export const MEMORY_PAIRING_PROBE = 'nessie-pairing-probe'

export type RememberClient = ReturnType<typeof createRememberClient>

/** How the client dials the memory service; tests answer it in-process. */
export type RememberFetch = (url: string, init: RequestInit) => Promise<Response>

/**
 * The pinned egress transport: the address is an operator setting, but every
 * request still goes through the SSRF-safe dialer, and a redirect is never
 * followed with the person's delegation on it.
 */
const pinnedRememberFetch: RememberFetch = (url, init) =>
  safeFetch(url, init, { credentialsPresent: true, maxRedirects: 0 })

/**
 * Remember's learning protocol as Nessie speaks it.
 *
 * Every human request carries Nessie's memory context, signed with the secret
 * the two services share (`X-Nessie-Memory-Context`): it binds the person,
 * their UnlikeOtherAI organisation and team, the local team, the agent, the
 * destination and the exact body. Maintenance (the fence an edit needs)
 * carries a maintenance token for no person instead. Nessie is the authority
 * for who is asking; no per-person credential exists anywhere.
 */
export const createRememberClient = (deps: {
  connection: RememberConnection
  fetch?: RememberFetch
  now?: () => number
}) => {
  const { connection } = deps
  const now = deps.now ?? Date.now
  const seconds = () => Math.floor(now() / 1000)
  /** A context for one request, valid for thirty seconds from a clock that may run a little ahead. */
  const signedContext = (binding: ReturnType<typeof RememberBindingSchema.parse>): string => {
    const issuedAt = seconds() - CLOCK_SKEW_SECONDS
    return signLearningToken(connection.key, LearningTokenTypes.context, {
      aud: connection.origin,
      binding,
      exp: issuedAt + CLOCK_SKEW_SECONDS + TOKEN_TTL_SECONDS,
      iat: issuedAt,
      iss: connection.nessieIssuer,
      jti: randomUUID(),
      sub: binding.subject,
    })
  }

  const send = async <K extends RememberEndpoint>(
    endpoint: K,
    body: unknown,
    headers: Record<string, string>,
  ): Promise<Output<K>> => {
    let response: Response
    try {
      if (!Object.hasOwn(ENDPOINTS, endpoint)) throw new Error('Unknown learning endpoint')
      const payload = JSON.stringify(body)
      const signedHeaders = { ...headers, Accept: 'application/json', 'Content-Type': 'application/json' }
      const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      response = connection.localPipe
        ? await postRememberPipe(connection, connection.localPipe, endpoint, payload, signedHeaders, signal)
        : await (deps.fetch ?? pinnedRememberFetch)(`${connection.origin}/v1/learning/${endpoint}`,
          { body: payload, headers: signedHeaders, method: 'POST', signal })
    } catch {
      throw new RememberRequestError('unavailable', 'memory_service_unreachable')
    }
    type Envelope = { data?: unknown; error?: { code?: unknown }; status?: unknown }
    const envelope = await response.json().catch(() => null) as Envelope | null
    if (!response.ok || envelope?.status !== 'success') {
      const code = typeof envelope?.error?.code === 'string' ? envelope.error.code : 'invalid_response'
      throw new RememberRequestError(responseFailure(response.status, code), code, response.status)
    }
    const parsed = ENDPOINTS[endpoint].output.safeParse(envelope.data)
    if (!parsed.success) throw new RememberRequestError('unavailable', 'invalid_response', response.status)
    return parsed.data as Output<K>
  }

  return {
    /** A request made as the live person, for one agent's memories. */
    async human<K extends RememberHumanEndpoint>(
      endpoint: K,
      body: unknown,
      person: RememberPerson,
    ): Promise<Output<K>> {
      const operation = ENDPOINTS[endpoint].operation as 'memory.read' | 'memory.write'
      const identity = person.actor.actionContext.uoaIdentity
      const localTeamId = person.actor.tenant.teamId
      const userId = person.actor.actor.actorType === 'user' ? person.actor.actor.actorId : null
      if (!identity?.assuranceCredentialId || identity.tokenVersion === null || !localTeamId || !userId) {
        throw new RememberRequestError('identity_required', 'uoa_identity_required')
      }
      const binding = RememberBindingSchema.parse({
        agentId: person.agentId,
        bodyHash: rememberRequestHash({ body, endpoint }),
        destinationId: person.destinationId,
        grantId: `${person.grantId ?? randomUUID()}.uoa.${identity.assuranceCredentialId}`,
        localOrganizationId: person.actor.tenant.organizationId,
        localTeamId,
        operation,
        organizationId: identity.organizationId,
        requestId: person.actor.actionContext.requestId,
        runId: person.runId ?? null,
        subject: identity.subject,
        teamId: identity.teamId,
        tokenVersion: identity.tokenVersion,
      })
      return send(endpoint, body, { 'X-Nessie-Memory-Context': signedContext(binding) })
    },

    /**
     * The pairing check: one read round trip as Nessie itself, for no person.
     * It succeeds only when the memory service is switched on, holds this
     * Nessie's secret and origins, can verify a database admission and can
     * reach Nessie's source check — everything a person's request needs before
     * the person. It reads and writes no memory.
     */
    async probe(): Promise<void> {
      const body = {}
      await send('health', body, {
        'X-Nessie-Memory-Context': signedContext(RememberBindingSchema.parse({
          agentId: MEMORY_PAIRING_PROBE,
          bodyHash: rememberRequestHash({ body, endpoint: 'health' }),
          destinationId: `probe:${MEMORY_PAIRING_PROBE}`,
          grantId: `probe.${randomUUID()}`,
          localOrganizationId: MEMORY_PAIRING_PROBE,
          localTeamId: MEMORY_PAIRING_PROBE,
          operation: 'memory.read',
          organizationId: MEMORY_PAIRING_PROBE,
          requestId: randomUUID(),
          runId: null,
          subject: MEMORY_PAIRING_PROBE,
          teamId: MEMORY_PAIRING_PROBE,
          tokenVersion: 0,
        })),
      })
    },

    /**
     * Opens the one-use review window an edit is admitted in. A maintenance
     * token bound to the original external team, event and exact body — never
     * a person's context.
     */
    async fence(
      body: { cohort: RememberCohort; epoch: number; reviewId: string } & Record<string, unknown>,
    ) {
      RememberCohortSchema.parse(body.cohort)
      const issuedAt = seconds() - CLOCK_SKEW_SECONDS
      return send('fence', body, {
        'X-Nessie-Memory-Maintenance': signLearningToken(connection.key, LearningTokenTypes.maintenance, {
          aud: connection.origin,
          bodyHash: rememberRequestHash({ body, endpoint: 'fence' }),
          endpoint: 'fence',
          eventId: `${body.reviewId}:${body.epoch}:fence`,
          exp: issuedAt + CLOCK_SKEW_SECONDS + TOKEN_TTL_SECONDS,
          iat: issuedAt,
          iss: connection.nessieIssuer,
          jti: randomUUID(),
          organizationId: body.cohort.organizationId,
          teamId: body.cohort.teamId,
          scope: 'memory.maintain',
          sub: LEARNING_MAINTENANCE_SUBJECT,
        }),
      })
    },
  }
}
