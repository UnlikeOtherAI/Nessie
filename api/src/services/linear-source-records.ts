import type { PrismaClient } from '@prisma/client'
import { isAdminActor, type AuthorizedActionContext, type BoardRecord, type BoardSourceRecord } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import { projectManagedSourceRecords, type LivePersonDisplayResolver } from '@nessie/team-admin'
import { organizationPersonNames } from './organization-person-names.js'

export const boardSourceRecordsForViewer = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, records: readonly BoardSourceRecord[],
    displays: LivePersonDisplayResolver | undefined, board?: BoardRecord,
): Promise<BoardSourceRecord[]> => {
  if (!board?.managedSourceId && !records.some(record => record.managedBoards)) return [...records]
  return projectManagedSourceRecords(prisma, records, {
    organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
    userId: actor.actor.actorId, isOrganizationAdmin: isAdminActor(actor),
  }, organizationPersonNames(prisma, { organizationId: actor.tenant.organizationId,
    teamId: selectedTeamIdOf(actor.tenant),
    uoaIdentity: actor.actionContext.uoaIdentity }, displays), board)
}
