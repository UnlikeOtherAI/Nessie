import { projectInTeamWhere } from '@nessie/db'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { resolveDisclosureViewer, type DisclosureAccessPrisma } from './disclosure-viewer.js'
import { viewerSatisfiesBasis } from './disclosure-predicate.js'
import type { LiveEntitlements } from './uoa-live-entitlements.js'

/** Private work retains its explicit owner/project grant, beyond ordinary public-project reading. */
export const canReadPrivateTicketWorkSource = async (
  prisma: DisclosureAccessPrisma,
  input: { organizationId: string; teamId: string; userId: string; ownerUserId: string;
    agentId: string; projectIds: readonly string[]; sourceActor?: AuthorizedActionContext;
    liveEntitlements?: LiveEntitlements; uoaIdentity?: UoaSessionIdentity },
): Promise<boolean> => {
  if (input.ownerUserId !== input.userId) return false
  const projectIds = [...new Set(input.projectIds)]
  if (projectIds.length === 0) return false
  // Do not expand public-project discovery into the private work grant. The
  // historical thread reader has always required this explicit project basis.
  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    teamId: input.teamId, sourceActor: input.sourceActor,
    liveEntitlements: input.liveEntitlements, uoaIdentity: input.uoaIdentity,
  })
  if (!viewerSatisfiesBasis([{ scopeType: 'agent', scopeId: input.agentId },
    ...projectIds.map(scopeId => ({ scopeType: 'project', scopeId }))], viewer)) return false
  const projects = await prisma.project.findMany({ where: {
    id: { in: projectIds }, organizationId: input.organizationId, deletedAt: null,
    AND: [projectInTeamWhere(input.teamId)],
  }, select: { id: true } })
  return projects.length === projectIds.length
}
