import {
  TableAccessSchema,
  type AuthorizedActionContext,
  type TableAccess,
  type TableActorDisplay,
  type TableHistoryEntry,
  type TableListItem,
  type TableSummary,
  type TableWriteRowsResult,
} from '@nessie/schemas'
import { parseTableActorRef, type TableAccessDecision, type TableHistoryRecord } from '@nessie/team-data'

import type { RouteDeps } from '../../routes/types.js'

// What the team database cannot say about a table: who `user:<id>` and
// `agent:<id>` are, and what its project is called. Read from the main
// database and the people directory for the viewer, at read time, and never
// stored. docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

type PresentDeps = Pick<RouteDeps, 'prisma' | 'personDisplays'>

type Names = {
  people: Map<string, string | null>
  agents: Map<string, string>
  projects: Map<string, string>
}

/** Every name the given actor references and projects need, in three reads. */
const namesFor = async (
  deps: PresentDeps, actor: AuthorizedActionContext, teamId: string,
  refs: readonly string[], projectIds: readonly string[],
): Promise<Names> => {
  const parsed = refs.map(parseTableActorRef)
  const userIds = [...new Set(parsed.flatMap((ref) => ref.kind === 'user' && ref.id ? [ref.id] : []))]
  const agentIds = [...new Set(parsed.flatMap((ref) => ref.kind === 'agent' && ref.id ? [ref.id] : []))]
  const organizationId = actor.tenant.organizationId
  const [people, agents, projects] = await Promise.all([
    userIds.length > 0
      ? deps.personDisplays.resolve(deps.prisma, { organizationId, teamId, userIds,
        identity: actor.actionContext.uoaIdentity })
      : Promise.resolve([]),
    agentIds.length > 0
      ? deps.prisma.agent.findMany({ where: { id: { in: agentIds }, organizationId },
        select: { id: true, name: true } })
      : Promise.resolve([]),
    projectIds.length > 0
      ? deps.prisma.project.findMany({ where: { id: { in: [...new Set(projectIds)] }, organizationId },
        select: { id: true, name: true } })
      : Promise.resolve([]),
  ])
  return {
    people: new Map(people.map((person) => [person.userId, person.displayName])),
    agents: new Map(agents.map((agent) => [agent.id, agent.name])),
    projects: new Map(projects.map((project) => [project.id, project.name])),
  }
}

const display = (names: Names, ref: string): TableActorDisplay => {
  const parsed = parseTableActorRef(ref)
  const name = parsed.kind === 'user' && parsed.id ? names.people.get(parsed.id) ?? null
    : parsed.kind === 'agent' && parsed.id ? names.agents.get(parsed.id) ?? null : null
  return { ...parsed, name }
}

const item = (names: Names, table: TableSummary): TableListItem => ({
  ...table,
  project: table.projectId ? { id: table.projectId, name: names.projects.get(table.projectId) ?? null } : null,
  updatedByDisplay: display(names, table.updatedBy),
  deletedByDisplay: table.deletedBy ? display(names, table.deletedBy) : null,
})

const refsOf = (table: TableSummary): string[] => [table.updatedBy, ...(table.deletedBy ? [table.deletedBy] : [])]

/** Tables as the list, the detail and the bin serve them. */
export const presentTables = async (
  deps: PresentDeps, actor: AuthorizedActionContext, teamId: string, tables: readonly TableSummary[],
): Promise<TableListItem[]> => {
  const names = await namesFor(deps, actor, teamId, tables.flatMap(refsOf),
    tables.flatMap((table) => (table.projectId ? [table.projectId] : [])))
  return tables.map((table) => item(names, table))
}

/** History entries with who made each change named. */
export const presentHistory = async (
  deps: PresentDeps, actor: AuthorizedActionContext, teamId: string, entries: readonly TableHistoryRecord[],
): Promise<TableHistoryEntry[]> => {
  const names = await namesFor(deps, actor, teamId, entries.map((entry) => entry.actor), [])
  return entries.map((entry) => ({ ...entry, actor: display(names, entry.actor) }))
}

/**
 * A write's answer with who changed each refused row first named: a
 * `version_conflict` serves the row as it is now, with its `updated_by`, and
 * `currentBy` says who that is, so the grid's toast names them.
 */
export const presentWriteResult = async (
  deps: PresentDeps, actor: AuthorizedActionContext, teamId: string, result: TableWriteRowsResult,
): Promise<TableWriteRowsResult> => {
  const refOf = (value: unknown): string | null => typeof value === 'string' && value.length > 0 ? value : null
  const refs = result.outcomes.flatMap((outcome) => {
    const ref = refOf(outcome.current?.values.updated_by)
    return ref ? [ref] : []
  })
  if (refs.length === 0) return result
  const names = await namesFor(deps, actor, teamId, refs, [])
  return {
    ...result,
    outcomes: result.outcomes.map((outcome) => {
      const ref = refOf(outcome.current?.values.updated_by)
      return ref ? { ...outcome, currentBy: display(names, ref) } : outcome
    }),
  }
}

/** What the viewer may do, as the wire says it: reading is implied by being served the table at all. */
export const presentAccess = (access: TableAccessDecision): TableAccess =>
  TableAccessSchema.parse({ canEdit: access.canEdit, canWidenToTeam: access.canWidenToTeam })
