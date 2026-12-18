import type { PrismaClient } from '@prisma/client'
import { openTableImportAttachment } from '@nessie/knowledge'
import type { FileService, HumanAuthorityAdmission } from '@nessie/runtime'
import type { TeamDataImportJobPayload } from '@nessie/schemas'
import { prepareImportViewer } from './team-data-import-authority.js'
import { runImportJob, type TeamDataConnections, type TableViewer } from '@nessie/team-data'

/**
 * `team-data.import`: insert an import's rows, 500 a transaction, as whoever
 * started it: the person, or the agent with an unattended run's reach
 * (`unattendedAgentTableViewer`). The job carries ids only; the source is the one the
 * import recorded in the team's database, read again through this worker's
 * FileService. Any worker may run or resume it: progress lives in the
 * import's own row (docs/standards/horizontal-scaling/work-durability.md).
 * docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"
 */
export const executeTeamDataImportJob = async (
  deps: { prisma: PrismaClient; fileService: Pick<FileService, 'openStream'>; teamData: TeamDataConnections;
    humanAuthorityAdmission?: HumanAuthorityAdmission },
  payload: TeamDataImportJobPayload,
): Promise<void> => {
  const { actor, organizationId, teamId } = payload
  // This routing envelope opens the team's bookkeeping only. Every source read and
  // row batch below obtains a freshly admitted viewer from the original import.
  const viewer: TableViewer = { organizationId, teamId, actor, readsProject: async () => false,
    readsTeam: async () => false, mayWidenProject: async () => false }
  await runImportJob({ teamData: deps.teamData, prisma: deps.prisma }, viewer, {
    importId: payload.importId,
    admit: record => prepareImportViewer(deps, payload, record),
    openSource: async (reference) => ({
      reference, ...openTableImportAttachment(deps.fileService, payload.organizationId, reference),
    }),
  })
}
