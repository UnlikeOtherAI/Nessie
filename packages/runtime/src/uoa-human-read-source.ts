import { Prisma, type PrismaClient, type UoaAssuranceCredential } from '@prisma/client'
import type { HumanAuthorityScope } from './uoa-human-admission.js'
import type { UoaLiveEntitlementsPrisma } from './uoa-live-entitlements.js'
import { decodePrismaJsonRow } from './prisma-json-row.js'

type Source = {
  ordinal: number; organization: { externalOrgId: string | null } | null
  principal: { uoaSub: string | null; tokenVersion: number } | null
  team: { id: string; externalOrgId: string | null; externalTeamId: string | null; systemManaged: boolean } | null
  member: boolean; custody: unknown
}

export type HumanReadSource = {
  references: Pick<Source, 'organization' | 'principal' | 'team'>
  /** This reader answers only the exact request's stable references. It cannot query or mutate. */
  db: UoaLiveEntitlementsPrisma
  custody: Pick<PrismaClient, 'uoaAssuranceCredential'>
  binding: string
  credentialExpiresAt: Date | null
}

/** Two set reads around remote admission replace per-owner reference/custody loops.
 * The application still runs the canonical live-entitlement and assurance code.
 * No profile or roster is stored. UOA decisions retain the factory's existing
 * absolute admission deadline; source snapshots never become a second authority.
 */
export const readHumanAuthoritySources = async (
  prisma: Pick<PrismaClient, '$queryRaw'>, scopes: readonly HumanAuthorityScope[],
): Promise<HumanReadSource[]> => {
  if (scopes.length > 1000) throw new Error('HUMAN_READ_BATCH_TOO_LARGE')
  if (!scopes.length) return []
  const rows = await prisma.$queryRaw<Source[]>(Prisma.sql`
    WITH requested AS (SELECT * FROM jsonb_to_recordset(${JSON.stringify(scopes.map((scope, ordinal) => ({
      ordinal, organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId,
      credentialId: scope.uoaIdentity?.assuranceCredentialId ?? null,
    })))}::jsonb) AS r(ordinal integer, "organizationId" uuid, "teamId" uuid, "userId" uuid, "credentialId" uuid))
    SELECT r.ordinal,
      CASE WHEN o.id IS NOT NULL THEN jsonb_build_object('externalOrgId', o.external_org_id) END AS organization,
      CASE WHEN u.id IS NOT NULL THEN jsonb_build_object('uoaSub', u.uoa_sub, 'tokenVersion', u.token_version) END AS principal,
      CASE WHEN t.id IS NOT NULL AND p.id IS NOT NULL THEN jsonb_build_object('id', t.id,
        'externalOrgId', t.external_org_id, 'externalTeamId', t.external_team_id, 'systemManaged', t.system_managed) END AS team,
      EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = r."organizationId"
        AND m.user_id = r."userId" AND m.deactivated_at IS NULL) AS member,
      to_jsonb(c) AS custody
    FROM requested r LEFT JOIN organizations o ON o.id = r."organizationId"
      LEFT JOIN users u ON u.id = r."userId"
      LEFT JOIN teams t ON t.id = r."teamId"
      LEFT JOIN projects p ON p.id = t.project_id AND p.organization_id = r."organizationId"
      LEFT JOIN uoa_assurance_credentials c ON c.id = r."credentialId"
    ORDER BY r.ordinal
  `)
  return rows.map(row => {
    const scope = scopes[row.ordinal]!
    const credential = decodePrismaJsonRow<UoaAssuranceCredential>('UoaAssuranceCredential', row.custody)
    const references = { organization: row.organization, principal: row.principal, team: row.team }
    const db = {
      organization: { findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === scope.organizationId ? row.organization : null },
      user: { findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === scope.userId ? row.principal : null },
      organizationMember: { findFirst: async ({ where }: { where: { organizationId: string; userId: string } }) =>
        row.member && where.organizationId === scope.organizationId && where.userId === scope.userId
          ? { id: scope.userId } : null },
      team: { findMany: async ({ where }: { where: { externalOrgId: string; externalTeamId: { in: string[] };
        project: { organizationId: string } } }) => row.team?.externalOrgId === where.externalOrgId
        && where.project.organizationId === scope.organizationId && row.team.externalTeamId
        && where.externalTeamId.in.includes(row.team.externalTeamId) ? [{ id: row.team.id }] : [] },
    } as unknown as UoaLiveEntitlementsPrisma
    const custody = { uoaAssuranceCredential: { findUnique: async ({ where }: { where: { id: string } }) =>
      credential?.id === where.id ? credential : null } } as unknown as Pick<PrismaClient, 'uoaAssuranceCredential'>
    return { references, db, custody, binding: JSON.stringify(row), credentialExpiresAt: credential?.expiresAt ?? null }
  })
}
