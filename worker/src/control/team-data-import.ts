import type { PrismaClient } from '@prisma/client'
import { openTableImportAttachment } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import type { TeamDataImportJobPayload } from '@nessie/schemas'
import { canModifyProject } from '@nessie/team-admin'
import { resolveTableViewerForUser, runImportJob, type TeamDataConnections } from '@nessie/team-data'

/**
 * `team-data.import`: insert an import's rows, 500 a transaction, as the
 * person who started it. The job carries ids only; the source is the one the
 * import recorded in the team's database, read again through this worker's
 * FileService. Any worker may run or resume it: progress lives in the
 * import's own row (docs/standards/horizontal-scaling/work-durability.md).
 * docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"
 */
export const executeTeamDataImportJob = async (
  deps: { prisma: PrismaClient; fileService: Pick<FileService, 'openStream'>; teamData: TeamDataConnections },
  payload: TeamDataImportJobPayload,
): Promise<void> => {
  const viewer = await resolveTableViewerForUser(deps.prisma, {
    organizationId: payload.organizationId, teamId: payload.teamId, userId: payload.userId,
  }, { canModifyProject })
  await runImportJob({ teamData: deps.teamData, prisma: deps.prisma }, viewer, {
    importId: payload.importId,
    openSource: async (reference) => ({
      reference, ...openTableImportAttachment(deps.fileService, payload.organizationId, reference),
    }),
  })
}
