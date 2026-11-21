import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { listAgentsForUser } from '@nessie/team-admin'
import { listSelectedTeamPeople } from '../services/selected-team-people.js'
import type { UoaIdentityDirectory } from '../services/uoa-identity-directory.js'

/** The same live team directory and agent entitlements the assignment pickers read. */
export const readMcpTaskAssignees = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, directory: UoaIdentityDirectory,
) => {
  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  const [people, agents] = await Promise.all([
    listSelectedTeamPeople(prisma, { organizationId, teamId, identity: actor.actionContext.uoaIdentity }, directory),
    listAgentsForUser(prisma, actor.actor.actorId, organizationId, teamId, isAdminActor(actor), false, actor),
  ])
  return { people: people.filter(person => !person.deactivatedAt).map(({ id, displayName }) => ({ id, displayName })),
    agents: agents.map(({ id, name }) => ({ id, name })) }
}
