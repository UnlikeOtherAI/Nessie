import { createHash, randomBytes } from 'node:crypto'
import { randomUUID } from 'node:crypto'
import type { AgentAccessScope, AgentAuthorizationGrant, PrismaClient } from '@prisma/client'

import { hasAnyMailAccessScope } from '../../mcp/scopes.js'
import { stagedMailboxRows, type StagedMailboxSelection } from './mailbox-selection.js'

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
  | {
      /**
       * Approved in this team, with further teams still to record: no code
       * exists until `finishAgentAuthorization` (authorization-teams.ts).
       */
      kind: 'teams_pending'
    }
  | { kind: 'not_pending' }

/** A further team the approver chose, as the team picker named it. */
export type PendingTeam = { organizationRef: string; teamRef: string }

/** A fresh one-time code and the columns that hold it. */
export const mintAuthorizationCode = (): {
  code: string
  data: { authorizationCodeExpiresAt: Date; authorizationCodeHash: string }
} => {
  const code = randomBytes(32).toString('base64url')
  return {
    code,
    data: {
      authorizationCodeExpiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
      authorizationCodeHash: hashAuthorizationCode(code),
    },
  }
}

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
    allTeams?: boolean
    approve: boolean
    approvedScopes: AgentAccessScope[]
    grant: AgentAuthorizationGrant
    /**
     * Mailboxes verified for the approving team (`verifyMailboxSelections`),
     * staged with the decision itself so a decision that loses its race stages
     * nothing. Kept only when `mail_read` is granted.
     */
    mailboxes?: readonly StagedMailboxSelection[]
    organizationId: string
    /**
     * Further teams to record before the approval completes. Only the
     * authorization-code grant takes them: the browser that approves is the
     * one that steps through those teams and hands the code back.
     */
    pendingTeams?: PendingTeam[]
    projectId: string
    requestId: string
    teamId: string | null
    teamAvatarUpload?: boolean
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

  const morePending = input.approve
    && input.grant === 'authorization_code'
    && !input.allTeams
    && (input.pendingTeams?.length ?? 0) > 0
  const minted = input.approve && input.grant === 'authorization_code' && !morePending
    ? mintAuthorizationCode()
    : undefined

  const mailboxes = input.approve && hasAnyMailAccessScope(granted)
    ? (input.mailboxes ?? []).filter((mailbox) => mailbox.teamId === input.teamId)
    : []

  const decided = await prisma.$transaction(async (tx) => {
    const changed = await tx.agentAuthorizationRequest.updateMany({
      data: input.approve
        ? {
            allTeams: input.allTeams === true,
            ...(input.teamAvatarUpload ? { teamAvatarUpload: true } : {}),
            approvedAt: new Date(),
            approvedByUserId: input.userId,
            approvedOrganizationId: input.organizationId,
            approvedProjectId: input.projectId,
            approvedScopes: granted,
            approvedTeamId: input.teamId,
            ...(input.uoaIdentity === undefined || input.uoaIdentity === null
              ? {}
              : { approvedUoaIdentity: input.uoaIdentity as never }),
            ...(minted ? minted.data : {}),
            // With further teams to record the request stays pending, held by
            // `approvedByUserId`: no credential can come of it until the
            // approver finishes.
            ...(mailboxes.length > 0
              ? {
                  mailboxes: stagedMailboxRows(input.requestId, mailboxes).map((row) => ({
                    id: randomUUID(),
                    teamId: row.teamId,
                    source: row.source,
                    mailboxConnectionId: row.mailboxConnectionId ?? null,
                    commsConnectionId: row.commsConnectionId ?? null,
                    ownerUserId: row.ownerUserId ?? null,
                    sourceRevision: row.sourceRevision,
                    providerAccountId: row.providerAccountId ?? null,
                    createdAt: new Date().toISOString(),
                  })) as never,
                }
              : {}),
            ...(morePending
              ? { pendingTeams: input.pendingTeams as never, status: 'pending' as const }
              : { status: 'approved' as const }),
          }
        : { status: 'denied' },
      // Conditional, so a second approver — or a decision racing the expiry
      // sweep — cannot overwrite a decision already made.
      where: {
        expiresAt: { gt: new Date() },
        grant: input.grant,
        id: input.requestId,
        status: 'pending',
        // Not already approved and waiting on further teams.
        approvedByUserId: null,
      },
    })
    return changed
  })

  if (decided.count !== 1) return { kind: 'not_pending' }
  if (morePending) return { kind: 'teams_pending' }
  return { kind: 'decided', ...(minted ? { authorizationCode: minted.code } : {}) }
}
