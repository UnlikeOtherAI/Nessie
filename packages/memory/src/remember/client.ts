import { randomUUID } from 'node:crypto'
import { LearningEndpoints } from '@remember-ninja/learning'

import {
  attributionFromActorContext,
  classifyUoaExchangeFailure,
  safeFetch,
  signWithUoaConfigKey,
  UoaDelegatedIdentityError,
  type UoaDelegatedIdentityService,
} from '@nessie/runtime'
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
  return { kind: 'read' }
}

const delegationFailure = (error: UoaDelegatedIdentityError): RememberRequestError => {
  if (error.code !== 'UOA_TOKEN_EXCHANGE_FAILED') {
    return new RememberRequestError('identity_required', error.code)
  }
  const meaning = classifyUoaExchangeFailure(error.exchangeFailure)
  return new RememberRequestError(
    meaning === 'identity' ? 'identity_required' : meaning === 'transient' ? 'unavailable' : 'delegation_missing',
    error.code,
  )
}

const responseFailure = (status: number, code: string): MemoryConnectionFailure =>
  status >= 500 && code !== 'learning_setup_required' ? 'unavailable' : 'refused'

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
 * Every human request carries the person's own UOA delegation for the one
 * operation (`X-UOA-Delegation`) and Nessie's signed memory context binding
 * that person, their selected team, the agent, the destination and the exact
 * body (`X-Nessie-Memory-Context`). Maintenance (the fence an edit needs)
 * carries Nessie's service token instead. No per-person Remember credential
 * exists anywhere.
 */
export const createRememberClient = (deps: {
  connection: RememberConnection
  delegation: UoaDelegatedIdentityService
  fetch?: RememberFetch
  now?: () => number
}) => {
  const { connection } = deps
  const now = deps.now ?? Date.now
  const seconds = () => Math.floor(now() / 1000)

  const send = async <K extends RememberEndpoint>(
    endpoint: K,
    body: unknown,
    headers: Record<string, string>,
  ): Promise<Output<K>> => {
    let response: Response
    try {
      response = await (deps.fetch ?? pinnedRememberFetch)(`${connection.origin}/v1/learning/${endpoint}`, {
        body: JSON.stringify(body),
        headers: { ...headers, Accept: 'application/json', 'Content-Type': 'application/json' },
        method: 'POST',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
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
      let delegated: Record<string, string>
      try {
        delegated = await deps.delegation.requestHeaders(
          attributionFromActorContext(person.actor, { agentId: null, systemComponent: 'memories' }),
          {
            accountLinkProductSlug: 'nessie',
            audience: connection.origin,
            delegationScope: operation,
            requireActiveTeam: true,
            requireUoaIdentity: true,
          },
        )
      } catch (error) {
        if (error instanceof UoaDelegatedIdentityError) throw delegationFailure(error)
        throw new RememberRequestError('unavailable', 'uoa_unavailable')
      }
      const delegation = delegated['X-UOA-Delegation']
      if (!delegation) throw new RememberRequestError('identity_required', 'uoa_delegation_absent')
      const issuedAt = seconds() - CLOCK_SKEW_SECONDS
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
      return send(endpoint, body, {
        'X-Nessie-Memory-Context': signWithUoaConfigKey(connection.signing, {
          aud: connection.origin,
          binding,
          exp: issuedAt + CLOCK_SKEW_SECONDS + TOKEN_TTL_SECONDS,
          iat: issuedAt,
          iss: connection.nessieIssuer,
          jti: randomUUID(),
          sub: identity.subject,
        }),
        'X-UOA-Delegation': delegation,
      })
    },

    /**
     * Opens the one-use review window an edit is admitted in. A service
     * token bound to the original external team, event and exact body — never a
     * person's delegation.
     */
    async fence(
      body: { cohort: RememberCohort; epoch: number; reviewId: string } & Record<string, unknown>,
    ) {
      RememberCohortSchema.parse(body.cohort)
      const issuedAt = seconds() - CLOCK_SKEW_SECONDS
      return send('fence', body, {
        'X-Nessie-Memory-Maintenance': signWithUoaConfigKey(connection.signing, {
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
          sub: connection.maintenanceSubject,
        }),
      })
    },
  }
}
