import type { FastifyReply, FastifyRequest } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { invalidateUoaLiveCaches } from '@nessie/runtime'
import { sendApiError } from '../lib/api.js'
import {
  updateUoaTeamIdentity,
  resolveUoaRosterTeam,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion,
  type UoaRosterDeps,
} from '../services/uoa-org-roster.js'

/** Shared HTTP relay for the team profile and its legacy project settings doorway. */
export const createTeamIdentityRelay = (prisma: PrismaClient, rosterDeps: UoaRosterDeps) => {
  const UOA_SESSION_MESSAGE =
    'This team is managed by UnlikeOtherAI. Sign in with UnlikeOtherAI and select this '
    + 'team to rename it.'

  /**
   * Relay a team rename to UnlikeOtherAI and answer with the name UOA
   * stored, or `null` once a refusal has been written to `reply`.
   *
   * The assertion UOA verifies names the caller's active org AND team, and UOA
   * additionally requires the asserted team to equal the one in the route,
   * so this can only ever rename the team the caller is standing in. That
   * is also the local entitlement rule: the owner/admin gate above was resolved
   * against the session's organisation.
   */
  return async (
    request: FastifyRequest,
    reply: FastifyReply,
    input: {
      actorContext: AuthorizedActionContext
      name: string
      slug?: string | undefined
      teamId: string
    },
  ): Promise<{ name: string; slug: string | null } | null> => {
    if (input.teamId !== selectedTeamIdOf(input.actorContext.tenant)) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return null
    }
    const team = await resolveUoaRosterTeam(prisma, {
      organizationId: input.actorContext.tenant.organizationId,
      teamId: input.teamId,
    })
    if (!team) {
      sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', UOA_SESSION_MESSAGE)
      return null
    }

    try {
      const stored = await updateUoaTeamIdentity(
        team,
        { name: input.name, ...(input.slug === undefined ? {} : { slug: input.slug }) },
        await withUoaRosterSubjectAssertion(
          team,
          input.actorContext.actionContext.uoaIdentity,
          rosterDeps,
        ),
      )
      invalidateUoaLiveCaches()
      return { name: stored.name ?? input.name, slug: stored.slug }
    } catch (error) {
      if (error instanceof UoaRosterIdentityError) {
        sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', UOA_SESSION_MESSAGE)
        return null
      }
      if (error instanceof UoaRosterRejectedError) {
        // UOA re-resolves the caller's live `teams.manage` capability and its
        // own name rules, so its refusal is the answer — never a reason to
        // write locally.
        sendApiError(
          reply,
          error.statusCode === 403 || error.statusCode === 404 ? error.statusCode : 400,
          'TEAM_RENAME_REJECTED',
          'UnlikeOtherAI refused the change. The address may already be taken or not '
            + 'allowed, or you may not have permission to change this team there.',
        )
        return null
      }
      if (error instanceof UoaRosterUnavailableError) {
        request.log.warn({ err: error }, 'uoa team rename relay failed')
        sendApiError(
          reply,
          502,
          'UOA_DIRECTORY_UNAVAILABLE',
          'The UnlikeOtherAI directory is temporarily unavailable',
        )
        return null
      }
      throw error
    }
  }

}
