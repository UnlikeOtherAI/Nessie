import type { FastifyReply, FastifyRequest } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, SupervisionRefusal } from '@nessie/schemas'

import { sendApiError } from '../lib/api.js'
import {
  resolveSupervisionStanding,
  type SupervisionStanding,
  type SupervisionStandingDeps,
} from '../services/member-supervision.js'
import { sendMemberManagementError } from './member-management-errors.js'

/**
 * The one standing check for a team admin acting on one member, shared by
 * the supervision routes and the agent-rules routes
 * (docs/standards/member-supervision.md, docs/standards/member-agent-rules.md):
 * the reader is one of the selected team's admins and the member an ordinary
 * member of it, from live authority. A provider roster failure is answered
 * here; `null` means a reply was already sent.
 */
export const createMemberStanding = (prisma: PrismaClient, standingDeps: SupervisionStandingDeps) =>
  async (
    request: FastifyRequest,
    reply: FastifyReply,
    actorContext: AuthorizedActionContext,
    userId: string,
  ): Promise<SupervisionStanding | null> => {
    try {
      return await resolveSupervisionStanding(prisma, actorContext, userId, standingDeps)
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return null
      throw error
    }
  }

/** Words for a change the standing refuses: nobody changes it for themselves or for an admin. */
export const MEMBER_CHANGE_REFUSALS = {
  administrator: 'Owners and admins are never supervised.',
  not_signed_in: 'They can be supervised once they have signed in.',
  self: 'You cannot supervise yourself.',
} as const

const RULES_REFUSALS = {
  administrator: "An owner's or admin's agents follow only their own instructions.",
  not_signed_in: 'They can be given agent rules once they have signed in.',
  self: "Another of the team's admins sets your agent rules.",
} as const

/**
 * The member a change to their agent rules may be made for, or null with the
 * refusal sent: 403 for a reader who is not one of the team's admins, for
 * themselves and for another admin; 404 for somebody outside the team.
 */
export const requireRulesTarget = (
  standing: SupervisionStanding,
  reply: FastifyReply,
): { organizationId: string; teamId: string; userId: string } | null => {
  if (standing.kind === 'member') {
    return { organizationId: standing.organizationId, teamId: standing.teamId, userId: standing.userId }
  }
  if (standing.kind === 'reader_not_admin') {
    sendApiError(reply, 403, 'ORGANIZATION_ADMIN_REQUIRED', "Only the team's admins change a member's agent rules.")
  } else if (standing.refusal === 'not_in_team') {
    sendApiError(reply, 404, 'MEMBER_NOT_FOUND', 'Member not found')
  } else {
    sendApiError(reply, 403, 'MEMBER_RULES_REFUSED', RULES_REFUSALS[standing.refusal])
  }
  return null
}

/**
 * The read side: an admin of the team may read what is set for anyone in it,
 * with the refusal that says why they may not change it; nobody else reads.
 */
export const readableRulesTarget = (
  standing: SupervisionStanding,
  reply: FastifyReply,
): { refusal?: SupervisionRefusal } | null => {
  if (standing.kind === 'reader_not_admin') {
    sendApiError(reply, 403, 'ORGANIZATION_ADMIN_REQUIRED', "Only the team's admins read a member's agent rules.")
    return null
  }
  if (standing.kind === 'refused' && standing.refusal === 'not_in_team') {
    sendApiError(reply, 404, 'MEMBER_NOT_FOUND', 'Member not found')
    return null
  }
  return standing.kind === 'refused' ? { refusal: standing.refusal } : {}
}
