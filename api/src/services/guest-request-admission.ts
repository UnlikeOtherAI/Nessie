import type { PrismaClient } from '@prisma/client'
import { attachGuestReach, NO_SELECTED_TEAM_ID } from '@nessie/db'
import {
  createUoaOrgMeRequestScope,
  retireUoaOrgMeRequestScope,
  type GuestAuthorityAdmission,
} from '@nessie/runtime'
import { parseProjectId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'

import type { SessionTokenClaims } from '../auth/session.js'
import { createActorContextFromClaims } from './auth.js'
import { readGuestProjectIds } from './guest-setup.js'
import { attachRequestUoaRead } from './request-uoa-read.js'

type Refusal = { ok: false; status: number; code: string; message: string }

/** A guest asked for something outside the projects shared with them. */
export const GUEST_ROUTE_REFUSED: Refusal = { ok: false, status: 403, code: 'GUEST_NOT_ALLOWED',
  message: 'This is not shared with you.' }
const GUEST_UNAVAILABLE: Refusal = { ok: false, status: 503, code: 'UOA_AUTHORIZATION_UNAVAILABLE',
  message: 'UnlikeOtherAI could not verify your access. Please retry.' }
// The standing changed (made a member, removed, invited again): a renewed
// session is issued for whatever UnlikeOtherAI says now, or refused.
const GUEST_RENEW: Refusal = { ok: false, status: 403, code: 'UOA_SELECTED_TEAM_REQUIRED',
  message: 'Renew your session to verify your current team access.' }

/**
 * Admits one request from a project guest's session
 * (docs/plans/2026-12-17-project-guests). UnlikeOtherAI must still report the
 * guest standing this person's memberships were set up for; their reach is the
 * projects they are a member of now, read on every request.
 *
 * The actor is an ordinary one with two differences: its role is `guest`, and
 * its tenant names no team (`NO_SELECTED_TEAM_ID`), so code that has not been
 * taught the reach (`reachOf`) finds nothing rather than the team.
 */
export const admitGuestRequest = async (
  deps: { prisma: Pick<PrismaClient, 'guestSetup' | 'projectMember'>; guestAuthority?: GuestAuthorityAdmission },
  input: { claims: SessionTokenClaims; reusable: boolean },
): Promise<{ ok: true; actorContext: AuthorizedActionContext } | Refusal> => {
  const { claims } = input
  if (!deps.guestAuthority) return GUEST_UNAVAILABLE
  if (!claims.uoaIdentity) return GUEST_RENEW
  const uoaReadScope = input.reusable ? createUoaOrgMeRequestScope() : undefined
  let attached = false
  try {
    const decision = await deps.guestAuthority({
      organizationId: claims.org, teamId: claims.team, userId: claims.sub, uoaIdentity: claims.uoaIdentity,
    }, { fresh: !input.reusable, ...(uoaReadScope ? { uoaReadScope } : {}) })
    if (decision.status === 'unavailable') return GUEST_UNAVAILABLE
    if (decision.status !== 'allowed') return GUEST_RENEW
    const setup = await deps.prisma.guestSetup.findUnique({
      where: { teamId_userId: { teamId: claims.team, userId: claims.sub } },
      select: { standingId: true },
    })
    if (setup?.standingId !== decision.entitlements.standing.standingId) return GUEST_RENEW
    const projectIds = await readGuestProjectIds(deps.prisma, { teamId: claims.team, userId: claims.sub })
    const actorContext = createActorContextFromClaims(claims)
    const projectId = projectIds.includes(claims.proj) ? claims.proj : projectIds[0]
    actorContext.actor.roles = ['guest']
    actorContext.tenant = {
      organizationId: actorContext.tenant.organizationId,
      teamId: parseTeamId(NO_SELECTED_TEAM_ID),
      ...(projectId ? { projectId: parseProjectId(projectId) } : {}),
    }
    actorContext.actionContext.uoaTeamRoles = {}
    attachGuestReach(actorContext.tenant, { teamId: claims.team, projectIds })
    if (uoaReadScope) attachRequestUoaRead(actorContext, uoaReadScope)
    attached = true
    return { ok: true, actorContext }
  } finally {
    if (uoaReadScope && !attached) retireUoaOrgMeRequestScope(uoaReadScope)
  }
}
