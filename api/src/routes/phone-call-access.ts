import { resolveSelectedTeamManagement } from '@nessie/team-admin'
import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

export const resolvePhoneCallAccess = async (deps: RouteDeps,
  request: Parameters<typeof deps.requireActorContext>[0],
  reply: Parameters<typeof deps.requireActorContext>[1], manage = true) => {
  const actor = deps.requireActorContext(request, reply)
  if (!actor || !deps.requireUserActor(actor, reply)) return null
  if (!actor.tenant.teamId) { sendApiError(reply, 403, 'FORBIDDEN', 'Select a team'); return null }
  const access = await resolveSelectedTeamManagement(deps.prisma, actor,
    { assuranceResolver: deps.uoaAssuranceResolver })
  if (!access.isTeamMember || (manage && !access.canManageTeam) || access.teamId !== actor.tenant.teamId) {
    sendApiError(reply, 403, 'FORBIDDEN', 'Call access unavailable'); return null
  }
  return { actor, canManageTeam: access.canManageTeam }
}

export const authorizePhoneCalls = async (deps: RouteDeps,
  request: Parameters<typeof deps.requireActorContext>[0],
  reply: Parameters<typeof deps.requireActorContext>[1], manage = true) =>
  (await resolvePhoneCallAccess(deps, request, reply, manage))?.actor ?? null
