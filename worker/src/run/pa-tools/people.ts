import { Prisma } from '@prisma/client'
import { parseUserId, type TeamMemberRecord } from '@nessie/schemas'
import {
  listTeamMembersWithLocalReferences,
  resolveUoaRosterTeam,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  type UoaRosterDeps,
  type UoaRosterTeam,
} from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireActingUserId } from './access.js'
import { clampLimit, formatSection } from './tool-output.js'

/**
 * `people_search` mirrors what the Members page shows. On a UOA-linked team
 * the roster of record is UnlikeOtherAI's org API — the same
 * scoped reader `GET /api/team/members` relays — and the
 * local user table answers only when the team is not UOA-linked (local mode).
 * A failed UOA read is reported in words, never silently answered from local
 * rows: a stale local list naming people UOA has removed is worse than an
 * honest error.
 */

const matchesQuery = (member: TeamMemberRecord, query: string): boolean =>
  (member.displayName ?? '').toLowerCase().includes(query)
  || (member.email ?? '').toLowerCase().includes(query)

const searchUoaRoster = async (
  context: BuiltinToolRuntimeContext,
  team: UoaRosterTeam,
  searchQuery: string,
  take: number,
  deps: UoaRosterDeps,
): Promise<ToolExecutionResult> => {
  let roster: TeamMemberRecord[]
  try {
    roster = []
    const cursors = new Set<string>()
    let cursor: string | undefined
    for (let pageIndex = 0; ; pageIndex += 1) {
      if (pageIndex >= 50) throw new UoaRosterUnavailableError('The team roster is incomplete.')
      const page = await listTeamMembersWithLocalReferences(context.prisma, {
        team, identity: context.actorContext.actionContext.uoaIdentity,
        query: { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) },
      }, { ...deps, assuranceResolver: deps.assuranceResolver ?? context.uoaAssuranceResolver })
      roster.push(...page.items)
      if (!page.meta.hasMore) break
      const next = page.meta.nextCursor
      if (!next || cursors.has(next)) throw new UoaRosterUnavailableError('The team roster is incomplete.')
      cursors.add(next)
      cursor = next
    }
  } catch (error) {
    if (
      error instanceof UoaRosterUnavailableError
      || error instanceof UoaRosterRejectedError
      || error instanceof UoaRosterIdentityError
    ) {
      throw new Error(
        'The team roster lives in UnlikeOtherAI and could not be read '
        + `(${error.message}). The local user table is not the roster of `
        + 'record here, so no local answer is given — try again shortly.',
      )
    }
    throw error
  }

  const query = searchQuery.toLowerCase()
  const matched = roster
    .filter((member) => matchesQuery(member, query))
    .sort((a, b) =>
      (a.displayName ?? a.uoaSub).localeCompare(b.displayName ?? b.uoaSub))
    .slice(0, take)

  const actingUserId = matched.length > 0 ? requireActingUserId(context) : null

  const lines = matched.map((member, index) => {
    const localUserId = member.userId
    const youLabel = localUserId === actingUserId ? ' (you)' : ''
    const parts = [
      `uoaSub=${member.uoaSub}`,
      ...(localUserId ? [`userId=${localUserId}`] : []),
      `role=${member.teamRole ?? member.orgRole ?? 'member'}`,
      ...(member.status ? [`status=${member.status}`] : []),
    ]
    const name = member.displayName ?? member.uoaSub
    const email = member.email ? ` <${member.email}>` : ''
    return `${index + 1}. ${name}${youLabel}${email} | ${parts.join(' | ')}`
  })

  return {
    inputSummary: `query=${searchQuery}`,
    outputPreview:
      formatSection(`People (${lines.length}) — UnlikeOtherAI team roster`, lines)
      || `No people matched "${searchQuery}" in the UnlikeOtherAI team roster.`,
    toolName: 'people_search',
  }
}

const searchLocalUsers = async (
  context: BuiltinToolRuntimeContext,
  teamId: string,
  searchQuery: string,
  take: number,
): Promise<ToolExecutionResult> => {
  const people = await context.prisma.user.findMany({
    where: {
      organizationMembers: {
        some: { organizationId: context.channel.organizationId, deactivatedAt: null },
      },
      teamMembers: { some: { teamId } },
      OR: [
        { displayName: { contains: searchQuery, mode: 'insensitive' } },
        { email: { contains: searchQuery, mode: 'insensitive' } },
      ],
    },
    orderBy: { displayName: 'asc' },
    select: {
      id: true,
      displayName: true,
      email: true,
      organizationMembers: {
        where: { organizationId: context.channel.organizationId },
        select: { role: true },
        take: 1,
      },
    },
    take,
  })

  const lines = people.map((person, index) => {
    const role = person.organizationMembers[0]?.role ?? 'member'
    const youLabel = person.id === requireActingUserId(context) ? ' (you)' : ''
    return `${index + 1}. ${person.displayName}${youLabel} <${person.email}> | userId=${person.id} | role=${role}`
  })

  return {
    inputSummary: `query=${searchQuery}`,
    outputPreview:
      formatSection(`People (${lines.length})`, lines) ||
      `No people matched "${searchQuery}".`,
    toolName: 'people_search',
  }
}

export const runPeopleSearchTool = async (
  context: BuiltinToolRuntimeContext,
  query: string,
  limit: unknown = 10,
  rosterDeps: UoaRosterDeps = {},
): Promise<ToolExecutionResult> => {
  const searchQuery = query.trim()
  if (!searchQuery) {
    throw new Error('query is required.')
  }
  const take = clampLimit(limit, 10)

  // The run's channel names the exact team. A failed binding/configuration
  // resolution cannot turn a UOA-bound organisation into a local directory.
  const channel = await context.prisma.channel.findFirst({
    where: {
      id: context.channel.id,
      organizationId: context.channel.organizationId,
    },
    select: { teamId: true },
  })
  if (!channel?.teamId) throw new Error('A selected team is required to search people.')
  const team = await resolveUoaRosterTeam(context.prisma, {
    organizationId: context.channel.organizationId,
    teamId: channel?.teamId,
  })
  if (team) {
    return searchUoaRoster(context, team, searchQuery, take, rosterDeps)
  }
  const organization = await context.prisma.organization.findUnique({
    where: { id: context.channel.organizationId }, select: { externalOrgId: true },
  })
  if (!organization || organization.externalOrgId) {
    throw new UoaRosterIdentityError('The selected team roster could not be resolved.')
  }
  return searchLocalUsers(context, channel.teamId, searchQuery, take)
}

export const runUpdatePreferencesTool = async (
  context: BuiltinToolRuntimeContext,
  preferences: Record<string, unknown> | null,
): Promise<ToolExecutionResult> => {
  if (!preferences || Object.keys(preferences).length === 0) {
    throw new Error('preferences must be a non-empty object.')
  }

  const userId = requireActingUserId(context)
  const updatedUser = await context.prisma.user.update({
    where: { id: parseUserId(userId) },
    data: { preferences: preferences as Prisma.InputJsonValue },
    select: {
      id: true,
      preferences: true,
    },
  })

  return {
    inputSummary: 'preferences',
    outputPreview: `Updated preferences for userId=${updatedUser.id}\n${JSON.stringify(
      updatedUser.preferences ?? {},
    )}`,
    toolName: 'update_preferences',
  }
}
