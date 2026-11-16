import type { FastifyInstance } from 'fastify'
import { ShellBootQuerySchema, ShellBootSchema,
  type ShellBoot, type ShellBootMembers, type ShellBootRefusal } from '@nessie/schemas'
import { createApiResponse, parseInput, parseOutput, sendApiError, type ApiFailure } from '../lib/api.js'
import { apiFailureOf, unexpectedApiFailure } from '../lib/error-handler.js'
import { reportApiResponseFailure } from '../lib/error-reporting.js'
import { timeAdmission } from '../lib/request-timing.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import type { AuthenticatedRequestState } from '../services/request-admission.js'
import type { RouteDeps } from './types.js'

type Actor = NonNullable<ReturnType<RouteDeps['requireActorContext']>>
type BootRead = {
  actor: Actor
  uoaReadScope: ReturnType<typeof requestUoaReadOf>
  host?: string
  team?: string
  ip: string
  authenticatedState: AuthenticatedRequestState
  origin?: string
}

/** Domain owners supply the same operations their individual GET handlers call. */
export type ShellBootOperations = {
  [Key in keyof ShellBootMembers]: (read: BootRead) => Promise<ShellBootMembers[Key]>
}

export class ShellBootReadError extends Error {
  constructor(readonly member: keyof ShellBootMembers, cause: unknown) {
    super('Shell boot read failed', { cause })
  }
}

const readMember = async <Key extends keyof ShellBootMembers>(
  operations: ShellBootOperations, member: Key, read: BootRead,
): Promise<ShellBootMembers[Key]> => {
  try { return await operations[member](read) }
  catch (error) { throw new ShellBootReadError(member, error) }
}

type OptionalMember = Exclude<keyof ShellBootMembers, 'me'>
type FailurePolicy = {
  resolve: (failure: ShellBootReadError) => ShellBootRefusal
  report: (member: OptionalMember, failure: ShellBootRefusal) => void
}
const MEMBER_PATHS = { organization: '/api/organizations/current', themes: '/api/themes',
  billingAccess: '/api/billing/access', tenantTeam: '/api/hosts/team', siteAgentPilot: '/api/site-agent/pilot' } as const

const readOptionalMember = async <Key extends OptionalMember>(
  operations: ShellBootOperations, member: Key, read: BootRead, policy: FailurePolicy,
): Promise<{ data: ShellBootMembers[Key] } | { failure: ShellBootRefusal }> => {
  try { return { data: await readMember(operations, member, read) } }
  catch (error) {
    if (!(error instanceof ShellBootReadError)) throw error
    const failure = policy.resolve(error)
    policy.report(member, failure)
    return { failure }
  }
}

export const readShellBoot = async (operations: ShellBootOperations, read: BootRead,
  heldRefusal: ShellBootRefusal, policy: FailurePolicy,
): Promise<ShellBoot> => {
  const [me, organization, billingAccess] = await Promise.all([
    readMember(operations, 'me', read), readOptionalMember(operations, 'organization', read, policy),
    readOptionalMember(operations, 'billingAccess', read, policy),
  ])
  const held = 'data' in billingAccess && billingAccess.data?.access.allowed === false
  const refuse = (member: OptionalMember) => {
    policy.report(member, heldRefusal)
    return { failure: heldRefusal }
  }
  const [themes, tenantTeam, siteAgentPilot] = await Promise.all([
    held ? refuse('themes') : readOptionalMember(operations, 'themes', read, policy),
    held ? refuse('tenantTeam') : readOptionalMember(operations, 'tenantTeam', read, policy),
    held ? refuse('siteAgentPilot') : readOptionalMember(operations, 'siteAgentPilot', read, policy),
  ])
  const answer: Record<string, unknown> = { me }
  const refusals: Record<string, ShellBootRefusal> = {}
  for (const [member, outcome] of Object.entries({ organization, themes, billingAccess, tenantTeam, siteAgentPilot })) {
    if ('failure' in outcome) refusals[member] = outcome.failure
    else answer[member] = outcome.data
  }
  return parseOutput(ShellBootSchema, { ...answer, ...(Object.keys(refusals).length ? { refusals } : {}) })
}

export const registerShellBootRoute = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'authenticateRequest' | 'requireUserActor'>,
  operations: ShellBootOperations,
  heldRefusal: ShellBootRefusal,
  knownFailureOf?: (failure: ShellBootReadError) => ApiFailure | null,
): void => {
  // Like /auth/me, this handler owns authentication. `public` only bypasses
  // automatic admission and the ordinary payment hold: no data is returned
  // without the selected-team admission below, exactly once per request.
  app.get('/api/shell/boot', { config: { public: true, sessionAuthority: 'selected-team' } }, async (request, reply) => {
    const authenticatedState = await timeAdmission(() => deps.authenticateRequest(request, reply))
    if (!authenticatedState) return reply
    if (authenticatedState.authority !== 'selected-team') {
      return sendApiError(reply, 401, 'REFRESH_REAUTH_REQUIRED', 'Renew your session to verify your current team access.')
    }
    const actor = authenticatedState.actorContext
    if (!deps.requireUserActor(actor, reply)) return reply
    const query = parseInput(ShellBootQuerySchema, request.query, reply)
    if (!query) return reply
    reply.header('Cache-Control', 'private, no-store')
    try {
      return createApiResponse(await readShellBoot(operations, {
        actor, authenticatedState, uoaReadScope: requestUoaReadOf(actor), ...query,
        ip: request.ip, origin: request.headers.origin,
      }, heldRefusal, {
        resolve: (failure) => {
          try {
            return knownFailureOf?.(failure) ?? apiFailureOf(failure.cause)
              ?? unexpectedApiFailure(request, failure.cause)
          } catch (error) { return unexpectedApiFailure(request, error) }
        },
        report: (member, failure) => reportApiResponseFailure(request, failure.status, MEMBER_PATHS[member]),
      }))
    } catch (error) {
      if (!(error instanceof ShellBootReadError)) throw error
      throw error.cause
    }
  })
}
