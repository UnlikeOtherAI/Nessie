import { Prisma, type PrismaClient, type User } from '@prisma/client'
import type { SessionTokenClaims } from '../auth/session.js'

type LocalFacts = { sessionActive: boolean; organizationPresent: boolean;
  externalOrgId: string | null; selectedTeamId: string | null }

/** One SQL statement for the stable person, active session, organisation and exact selected team. */
export const readUoaRequestLocalState = async (prisma: Pick<PrismaClient, '$queryRaw'>,
  claims: SessionTokenClaims,
): Promise<(LocalFacts & { user: User }) | null> => {
  const identity = claims.uoaIdentity!
  const rows = await prisma.$queryRaw<(User & LocalFacts)[]>(Prisma.sql`
    SELECT u.id, u.email, u.uoa_sub AS "uoaSub", u.display_name AS "displayName",
      u.password_hash AS "passwordHash", u.avatar_url AS "avatarUrl",
      u.avatar_attachment_id AS "avatarAttachmentId", u.pronouns, u.super_admin AS "superAdmin",
      u.token_version AS "tokenVersion", u.preferences, u.created_at AS "createdAt", u.updated_at AS "updatedAt",
      o.id IS NOT NULL AS "organizationPresent", o.external_org_id AS "externalOrgId", t.id AS "selectedTeamId",
      EXISTS (SELECT 1 FROM refresh_tokens r WHERE r.user_id = u.id
        AND r.session_id = ${claims.sid}::uuid AND r.revoked_at IS NULL
        AND r.expires_at > ${new Date()}) AS "sessionActive"
    FROM users u
    LEFT JOIN organizations o ON o.id = ${claims.org}::uuid
    LEFT JOIN teams t ON t.id = ${claims.team}::uuid
      AND EXISTS (SELECT 1 FROM projects p WHERE p.id = t.project_id AND p.organization_id = o.id)
      AND t.external_org_id = ${identity.organizationId} AND t.external_team_id = ${identity.teamId}
      AND t.system_managed = false
    WHERE u.id = ${claims.sub}::uuid
  `)
  const row = rows[0]
  if (!row) return null
  const { sessionActive, organizationPresent, externalOrgId, selectedTeamId, ...user } = row
  return { user, sessionActive, organizationPresent, externalOrgId, selectedTeamId }
}
