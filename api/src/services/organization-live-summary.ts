import type { MemberRole } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { readUoaOrganizationRoleContext, UoaRosterUnavailableError, type UoaRosterDeps } from '@nessie/team-admin'
import { readCurrentUoaTeamDirectory } from './uoa-directory-refresh.js'
import { mapUoaMemberRole } from './uoa-roles.js'

/** Names and roles are live upstream data; local rows retain product extension IDs only. */
export const organizationLiveSummary = async (
  organization: { name: string | null; externalOrgId: string | null },
  identity: UoaSessionIdentity | undefined, localRole: MemberRole | null, deps: UoaRosterDeps,
): Promise<{ name: string; role: MemberRole }> => {
  if (!organization.externalOrgId) {
    if (!organization.name || !localRole) throw new UoaRosterUnavailableError('Local organisation is incomplete.')
    return { name: organization.name, role: localRole }
  }
  const [directory, context] = await Promise.all([
    readCurrentUoaTeamDirectory(identity, deps),
    readUoaOrganizationRoleContext(organization.externalOrgId, identity, deps),
  ])
  const name = directory.entries.find(entry => entry.organizationId === organization.externalOrgId)?.orgName
  // A guest of the session's own team works in it as an ordinary member, as
  // request admission already decided (`authorizeUoaRequest`).
  const role = context.guest ? 'member' : mapUoaMemberRole(context.role)
  if (!name || !role) throw new UoaRosterUnavailableError('UnlikeOtherAI organisation display is unavailable.')
  return { name, role }
}
