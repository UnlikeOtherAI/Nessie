import { createHash, randomBytes } from 'node:crypto'
import type { AgentAccessScope, AgentAuthorizationGrant, PrismaClient } from '@prisma/client'

/**
 * A person's decision on a pairing request, whichever way the request arrived.
 *
 * The device grant (an agent printed a code) and the authorization-code grant
 * (ChatGPT or Claude sent the person's browser to the consent screen) ask the
 * same question of the same person — may this program work as you, with these
 * permissions, until this date — so they record the answer the same way.
 * What differs is only how the program collects it: the device grant's agent
 * polls, while the authorization-code grant's client is handed a one-time code
 * at its redirect URI, minted here inside the same conditional write.
 */

/**
 * Two minutes. The client exchanges the code the instant its redirect lands, so
 * anything longer is only time for a leaked code to be used (RFC 6749 §4.1.2
 * recommends no more than ten).
 */
export const AUTHORIZATION_CODE_TTL_MS = 2 * 60_000

export const hashAuthorizationCode = (code: string): string =>
  createHash('sha256').update(code).digest('hex')

export type AuthorizationDecisionOutcome =
  | {
      /** The one-time code for an approved authorization-code request. */
      authorizationCode?: string
      kind: 'decided'
    }
  | { kind: 'not_pending' }

/**
 * Record a human's decision.
 *
 * The approved scopes are intersected with what was requested: a screen that
 * offers fewer boxes than the program asked for must not be able to grant
 * more, and a request cannot grow its own grant by racing the approval.
 */
export const decideAgentAuthorization = async (
  prisma: PrismaClient,
  input: {
    approve: boolean
    approvedScopes: AgentAccessScope[]
    grant: AgentAuthorizationGrant
    organizationId: string
    projectId: string
    requestId: string
    teamId: string | null
    /** The approving human's UOA workspace, replayed by the credential later. */
    uoaIdentity?: unknown
    userId: string
  },
): Promise<AuthorizationDecisionOutcome> => {
  const request = await prisma.agentAuthorizationRequest.findFirst({
    select: { requestedScopes: true },
    where: { grant: input.grant, id: input.requestId },
  })
  if (!request) return { kind: 'not_pending' }

  const granted = input.approvedScopes.filter((scope) =>
    request.requestedScopes.includes(scope))

  const authorizationCode = input.approve && input.grant === 'authorization_code'
    ? randomBytes(32).toString('base64url')
    : undefined

  const decided = await prisma.agentAuthorizationRequest.updateMany({
    data: input.approve
      ? {
          approvedAt: new Date(),
          approvedByUserId: input.userId,
          approvedOrganizationId: input.organizationId,
          approvedProjectId: input.projectId,
          approvedScopes: granted,
          approvedTeamId: input.teamId,
          ...(input.uoaIdentity === undefined || input.uoaIdentity === null
            ? {}
            : { approvedUoaIdentity: input.uoaIdentity as never }),
          ...(authorizationCode
            ? {
                authorizationCodeExpiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
                authorizationCodeHash: hashAuthorizationCode(authorizationCode),
              }
            : {}),
          status: 'approved',
        }
      : { status: 'denied' },
    // Conditional, so a second approver — or a decision racing the expiry
    // sweep — cannot overwrite a decision already made.
    where: {
      expiresAt: { gt: new Date() },
      grant: input.grant,
      id: input.requestId,
      status: 'pending',
    },
  })

  if (decided.count !== 1) return { kind: 'not_pending' }
  return { kind: 'decided', ...(authorizationCode ? { authorizationCode } : {}) }
}
