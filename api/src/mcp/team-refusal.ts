import { canUseTeamSection, isSelectedTeam } from '@nessie/db'
import type { AuthorizedActionContext, ConfigurableTeamSection } from '@nessie/schemas'
import { readMemberSupervision } from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

/** Why this person may not run a team tool here, or null. */
export const teamToolRefusal = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, section: ConfigurableTeamSection | null,
): Promise<{ code: string; error: string } | null> => {
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  const personId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  if (personId && isSelectedTeam(teamId) && await readMemberSupervision(prisma, {
    organizationId: actor.tenant.organizationId, teamId, userId: personId,
  })) {
    return { code: 'SUPERVISED_MEMBER', error: "This is for the team's admins. Ask one of them to do it." }
  }
  if (section && !await canUseTeamSection(prisma, actor, section)) {
    return { code: 'TEAM_SECTION_DENIED', error: 'You do not have access to this section in the selected team.' }
  }
  return null
}
