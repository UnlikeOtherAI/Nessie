import { Prisma, type PrismaClient } from '@prisma/client'
import type { HumanAuthorityScope } from './uoa-human-admission.js'

type References = {
  organization: { externalOrgId: string | null }
  principal: { uoaSub: string | null }
  team: { externalOrgId: string | null; externalTeamId: string | null; systemManaged: boolean }
}

/** Stable product references only, read together; no UOA membership or profile is stored here. */
export const readUoaHumanReferences = async (prisma: Pick<PrismaClient, '$queryRaw'>,
  scope: HumanAuthorityScope,
): Promise<References | null> => {
  const rows = await prisma.$queryRaw<{
    externalOrgId: string | null; uoaSub: string | null
    teamExternalOrgId: string | null; externalTeamId: string | null; systemManaged: boolean
  }[]>(Prisma.sql`
    SELECT o.external_org_id AS "externalOrgId", u.uoa_sub AS "uoaSub",
      t.external_org_id AS "teamExternalOrgId", t.external_team_id AS "externalTeamId",
      t.system_managed AS "systemManaged"
    FROM organizations o
    JOIN users u ON u.id = ${scope.userId}::uuid
    JOIN teams t ON t.id = ${scope.teamId}::uuid
    JOIN projects p ON p.id = t.project_id AND p.organization_id = o.id
    WHERE o.id = ${scope.organizationId}::uuid
  `)
  const row = rows[0]
  return row ? { organization: { externalOrgId: row.externalOrgId }, principal: { uoaSub: row.uoaSub },
    team: { externalOrgId: row.teamExternalOrgId, externalTeamId: row.externalTeamId,
      systemManaged: row.systemManaged } } : null
}
