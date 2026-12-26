import type { PrismaClient } from '@prisma/client'
import { isTeamGuest } from '@nessie/db'
import type { ProjectDirectoryEntry, ProjectRecord, ProjectSharedTeam } from '@nessie/schemas'

import { uoaTeamAvatarImageUrl } from './auth.js'

/**
 * The other teams a project's boards are shared with, for the small team
 * pictures beside a shared project
 * (docs/standards/ticket-numbers-and-dependencies.md → "Shared projects").
 *
 * One query for a page of records the caller has already admitted. A team is
 * its UnlikeOtherAI id and public picture, never a name. A guest of the team is
 * in this project only and is told nothing about its other teams.
 */
type SharedTeamViewer = { teamId: string; userId: string; viewerIsGuest?: boolean }

export const sharedProjectTeam = (externalTeamId: string): ProjectSharedTeam => ({
  externalTeamId, avatarImageUrl: uoaTeamAvatarImageUrl(externalTeamId) ?? null,
})

const sharedTeamsByProject = async (
  prisma: PrismaClient, viewer: SharedTeamViewer, projectIds: readonly string[],
): Promise<Map<string, ProjectSharedTeam[]>> => {
  const teams = new Map<string, ProjectSharedTeam[]>()
  const isGuest = viewer.viewerIsGuest !== undefined ? viewer.viewerIsGuest : await isTeamGuest(prisma, viewer)
  if (projectIds.length === 0 || isGuest) return teams
  const shares = await prisma.resourceShare.findMany({
    where: {
      projectId: { in: [...projectIds] }, sourceTeamId: viewer.teamId, scope: 'board', memberManaged: true,
      status: 'active', health: 'healthy', effectiveAccess: { not: null },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      board: { archivedAt: null },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { projectId: true, recipientExternalTeamId: true },
  })
  for (const share of shares) {
    const held = teams.get(share.projectId) ?? []
    if (held.some((team) => team.externalTeamId === share.recipientExternalTeamId)) continue
    teams.set(share.projectId, [...held, sharedProjectTeam(share.recipientExternalTeamId)])
  }
  return teams
}

export const withProjectSharedTeams = async (
  prisma: PrismaClient, viewer: SharedTeamViewer, records: readonly ProjectRecord[],
): Promise<ProjectRecord[]> => {
  const teams = await sharedTeamsByProject(prisma, viewer, records.map((record) => record.id))
  return records.map((record) => ({ ...record, sharedTeams: teams.get(record.id) ?? [] }))
}

export const withDirectorySharedTeams = async (
  prisma: PrismaClient, viewer: SharedTeamViewer, entries: readonly ProjectDirectoryEntry[],
): Promise<ProjectDirectoryEntry[]> => {
  const teams = await sharedTeamsByProject(
    prisma, viewer, entries.flatMap((entry) => (entry.access === 'full' ? [entry.id] : [])))
  return entries.map((entry) => (entry.access === 'full'
    ? { ...entry, project: { ...entry.project, sharedTeams: teams.get(entry.id) ?? [] } } : entry))
}
