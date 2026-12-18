import { channelInTeamWhere, projectInTeamWhere, type GuestReach } from '@nessie/db'

import type { DisclosureViewer } from './disclosure-predicate.js'
import type { DisclosureAccessPrisma } from './disclosure-viewer.js'

/**
 * What a project guest may read of material carrying a disclosure basis
 * (docs/plans/2026-12-17-project-guests): their own, their projects, the
 * ordinary rooms of those projects they are in, and the agents working in
 * those same rooms. Never the organisation or the team: content drawn from the
 * wider team stays withheld from them, as it does from anyone outside it.
 *
 * Asked only for the request a guest's admission built (`guestReachOf` on its
 * tenant), which has already asked UnlikeOtherAI about them.
 */
export const guestDisclosureScopes = async (
  prisma: Pick<DisclosureAccessPrisma, 'agent' | 'channelMember' | 'project'>,
  organizationId: string,
  userId: string,
  reach: GuestReach,
): Promise<DisclosureViewer> => {
  const rooms = { organizationId, deletedAt: null, type: 'standard' as const, systemChannelType: null,
    ...channelInTeamWhere(reach) }
  const [channels, projects] = await Promise.all([
    prisma.channelMember.findMany({ where: { userId, channel: rooms }, select: { channelId: true } }),
    prisma.project.findMany({ where: { organizationId, deletedAt: null, ...projectInTeamWhere(reach) },
      select: { id: true } }),
  ])
  const agents = channels.length === 0 ? [] : await prisma.agent.findMany({
    where: { organizationId, bindings: { some: { channelId: { in: channels.map((row) => row.channelId) } } } },
    select: { id: true },
  })
  return {
    kind: 'user',
    teamId: null,
    userId,
    scopes: [
      { scopeId: userId, scopeType: 'user' },
      ...channels.map((row) => ({ scopeId: row.channelId, scopeType: 'channel' })),
      ...projects.map((row) => ({ scopeId: row.id, scopeType: 'project' })),
      ...agents.map((row) => ({ scopeId: row.id, scopeType: 'agent' })),
    ],
  }
}
