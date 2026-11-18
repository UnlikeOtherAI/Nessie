import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { verifySessionToken } from '../auth/session.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { appOfClaims, teamInApp } from '../lib/app-interface.js'
import { interfaceSignInRedirectUrl } from '../lib/family-origin.js'
import { loadUoaTeamDirectory } from '../services/auth.js'
import { isUoaConfigured, loadUoaSettings } from '../services/uoa-auth.js'
import { readUoaTeamAppInterfaces } from '../services/uoa-team-app.js'
import type { RouteDeps } from './types.js'

const QuerySchema = z.object({
  organizationId: z.string().trim().min(1).max(128),
  teamId: z.string().trim().min(1).max(128),
}).strict()

// The same parameters UOA's accepted-invitation page returns with (admin `lib/invitation-return.ts`).
const invitationReturn = (signIn: string, target: z.infer<typeof QuerySchema>): string => {
  const url = new URL(signIn)
  url.searchParams.set('uoa_invite_org', target.organizationId)
  url.searchParams.set('uoa_invite_team', target.teamId)
  return url.href
}

/**
 * `GET /api/team/invitations/app?organizationId&teamId`: where an invitation
 * the person holds is opened (docs/standards/team-hosts.md, "Two apps, one
 * sign-in"). An invitation to a team of the other app is accepted there, so a
 * link opened here is sent to that app's sign-in with the invitation; `url`
 * is null when it opens here, or when the team is neither in the person's
 * directory nor among their invitations, which this answers as if it did not
 * exist. It names an address and nothing of the team.
 */
export const registerTeamInvitationAppRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/team/invitations/app', { config: { sessionAuthority: 'organization', withoutAppTeam: true } }, async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(QuerySchema, request.query, reply)
    if (!query) return reply
    const token = deps.getAuthorizationToken(request)
    const verification = token ? await verifySessionToken(token, deps.authSecret) : null
    if (!verification?.ok || verification.claims.providerType !== 'uoa' || !isUoaConfigured()) {
      return sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', 'Sign in with UnlikeOtherAI to open this invitation.')
    }
    const { claims } = verification
    const userId = actorContext.actor.actorId
    const directory = await loadUoaTeamDirectory(deps.prisma, userId, {
      identity: claims.uoaIdentity, organizationId: claims.org, providerType: claims.providerType,
    }, { assuranceResolver: deps.uoaAssuranceResolver })
    const held = [...(directory.uoaTeams ?? []), ...(directory.uoaPendingInvites ?? [])]
      .some((team) => team.organizationId === query.organizationId && team.teamId === query.teamId)
    if (!held) return createApiResponse({ url: null })
    const invitedInterface = (await readUoaTeamAppInterfaces(deps.prisma, [query], userId))(query)
    if (teamInApp(invitedInterface, appOfClaims(claims))) return createApiResponse({ url: null })
    const signIn = interfaceSignInRedirectUrl(invitedInterface) ?? loadUoaSettings().redirectUrl
    return createApiResponse({ url: invitationReturn(signIn, query) })
  })
}
