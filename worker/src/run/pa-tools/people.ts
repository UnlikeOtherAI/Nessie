import { Prisma } from '@prisma/client'
import { generatorSetOf, searchEntities, type SearchHit, type SearchViewer } from '@nessie/retrieval'
import { parseUserId } from '@nessie/schemas'
import {
  createPersonSearchGenerator,
  readTeamRoster,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  type RosterPerson,
  type TeamRoster,
  type UoaRosterDeps,
} from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireActingUserId, resolveRunTeamId } from './access.js'
import { slackLookupPointer } from './slack-tools.js'
import { clampLimit, formatSection } from './tool-output.js'

/**
 * `people_search` is the shared search's person kind (`@nessie/retrieval`),
 * the one a person's search box asks: the run's team's roster from the
 * authority that holds it, every page of it, matched by name and email in any
 * language (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, T5).
 *
 * On an organisation UnlikeOtherAI binds, the roster of record is its team
 * roster, read as the person the run acts for; on an install without an
 * identity provider, the install's active local accounts in this team, never
 * the whole organisation. A failed UnlikeOtherAI read is reported in words,
 * never answered from local rows: a stale local list naming people UOA has
 * removed is worse than an honest error.
 */

/** A roster is read page by page; an agent can wait longer for it than a search box does. */
const ROSTER_DEADLINE_MS = 20_000

const rosterFailure = (detail: string): Error => new Error(
  'The team roster lives in UnlikeOtherAI and could not be read '
  + `(${detail}). The local user table is not the roster of `
  + 'record here, so no local answer is given — try again shortly.',
)

const isRosterError = (error: unknown): error is Error =>
  error instanceof UoaRosterUnavailableError
  || error instanceof UoaRosterRejectedError
  || error instanceof UoaRosterIdentityError

/** Each hit's line, with what the roster says about the person now. */
const personLines = async (
  context: BuiltinToolRuntimeContext,
  roster: TeamRoster,
  hits: readonly SearchHit<'person'>[],
  actingUserId: string,
): Promise<string[]> => {
  const subjects = roster.authority === 'uoa' && hits.length > 0
    ? new Map((await context.prisma.user.findMany({
      where: { id: { in: hits.map((hit) => hit.card.ref.id) } },
      select: { id: true, uoaSub: true },
    })).map((user) => [user.id, user.uoaSub]))
    : new Map<string, string | null>()
  const people = new Map<string, RosterPerson>(roster.people.flatMap((person) => {
    const key = roster.authority === 'uoa' ? person.uoaSub : person.userId
    return key ? [[key, person] as const] : []
  }))
  return hits.map((hit, index) => {
    const userId = hit.card.ref.id
    const person = people.get(roster.authority === 'uoa' ? subjects.get(userId) ?? '' : userId)
    const youLabel = userId === actingUserId ? ' (you)' : ''
    const name = person?.displayName ?? person?.email ?? person?.uoaSub ?? hit.card.title
    const email = person?.email ? ` <${person.email}>` : ''
    const parts = [
      ...(person?.uoaSub ? [`uoaSub=${person.uoaSub}`] : []),
      `userId=${userId}`,
      `role=${person?.role ?? 'member'}`,
      ...(person?.status ? [`status=${person.status}`] : []),
    ]
    return `${index + 1}. ${name}${youLabel}${email} | ${parts.join(' | ')}`
  })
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
  const viewer: SearchViewer = {
    organizationId: context.channel.organizationId,
    teamId: resolveRunTeamId(context),
    userId: requireActingUserId(context),
  }
  // One roster read per call, shared by the search and the lines it prints.
  const once: { read?: Promise<TeamRoster> } = {}
  const roster = (): Promise<TeamRoster> => {
    once.read ??= readTeamRoster(context.prisma, viewer, {
      uoaIdentity: context.actorContext.actionContext.uoaIdentity, rosterDeps,
    })
    return once.read
  }
  const { hits, coverage } = await searchEntities({
    viewer,
    request: { query: searchQuery, mode: 'lexical', kinds: ['person'], limit: take },
    generators: generatorSetOf(createPersonSearchGenerator(context.prisma, { roster })),
    embedQuery: async () => null,
    embeddingModel: null,
    // A tool answers one page; there is nothing to continue.
    continuation: { seal: () => '', open: () => { throw new Error('No continuation') } },
    remoteDeadlineMs: ROSTER_DEADLINE_MS,
  })
  const state = coverage.find((entry) => entry.kind === 'person')?.state
  if (state === 'timed_out') throw rosterFailure('it did not answer in time')
  // The search read the roster unless the query named nothing; the same read prints the lines.
  const people = await once.read?.catch((error: unknown) => {
    throw isRosterError(error) ? rosterFailure(error.message) : error
  })
  if (state !== 'searched') throw new Error('People search is unavailable right now; try again shortly.')

  const personHits = hits.filter((hit): hit is SearchHit<'person'> => hit.card.ref.kind === 'person')
  const lines = people ? await personLines(context, people, personHits, viewer.userId) : []
  const uoa = people?.authority === 'uoa'
  const found = formatSection(uoa ? `People (${lines.length}) — UnlikeOtherAI team roster` : `People (${lines.length})`,
    lines)
  const none = uoa
    ? `No people matched "${searchQuery}" in the UnlikeOtherAI team roster.`
    : `No people matched "${searchQuery}".`
  return {
    inputSummary: `query=${searchQuery}`,
    outputPreview: found || `${none}${await slackLookupPointer(context, 'people')}`,
    toolName: 'people_search',
  }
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
