import { withLinearAuthority } from './graphql.js'
import { SourceContainerGoneError, SourceRejectedError, type ConnectionContext,
  type ContainerDescription, type NormalisedItemLabel } from '@nessie/board-sources'
import type { LinearGraphQl } from './lanes.js'
import { linearStateCategory, normaliseLinearLabel, type LinearLabel } from './normalise.js'
import { TEAM_DESCRIPTION_QUERY, WORKSPACE_LABELS_QUERY } from './queries.js'

type Page<T> = { nodes: T[]; pageInfo?: { hasNextPage: boolean; endCursor: string | null } }
type State = { id: string; name: string; type: string; position: number }
type Project = { id: string; name: string; archivedAt: string | null; state?: string }
type Team = { states: Page<State>; projects?: Page<Project>;
  members: Page<{ id: string; name: string; email: string | null; active: boolean }>; labels: Page<LinearLabel> }

/** Independent cursors walk every team state and project, never a workspace-wide project list. */
export const describeLinearTeam = async (
  gql: LinearGraphQl, ctx: ConnectionContext, container: Record<string, unknown>,
): Promise<ContainerDescription> => {
  const states = new Map<string, State>()
  const projects = new Map<string, Project>()
  const labels = new Map<string, NormalisedItemLabel>()
  let first: Team | null = null
  let statesAfter: string | undefined
  let projectsAfter: string | undefined
  let statesDone = false
  let projectsDone = false
  const seen = new Set<string>()
  do {
    const cursor = JSON.stringify([statesAfter, projectsAfter, statesDone, projectsDone])
    if (seen.has(cursor)) throw new SourceRejectedError('LINEAR_PAGINATION_STALLED', 'Linear discovery did not advance.')
    seen.add(cursor)
    const { team } = await withLinearAuthority(gql, ctx)<{ team: Team | null }>(ctx.credential.accessToken,
      TEAM_DESCRIPTION_QUERY, {
      teamId: String(container.teamId ?? ''), ...(statesAfter ? { statesAfter } : {}),
      ...(projectsAfter ? { projectsAfter } : {}),
    }, { signal: ctx.signal })
    if (!team) throw new SourceContainerGoneError('That Linear team is no longer reachable')
    first ??= team
    if (!statesDone) for (const state of team.states.nodes) states.set(state.id, state)
    if (!projectsDone) for (const project of team.projects?.nodes ?? []) projects.set(project.id, project)
    for (const label of team.labels.nodes) labels.set(label.id, normaliseLinearLabel(label))
    const next = (page: Page<unknown> | undefined) => {
      if (!page?.pageInfo?.hasNextPage) return undefined
      if (!page.pageInfo.endCursor) throw new SourceRejectedError('LINEAR_PAGINATION_STALLED', 'Linear omitted its cursor.')
      return page.pageInfo.endCursor
    }
    if (!statesDone) { statesAfter = next(team.states); statesDone = !statesAfter }
    if (!projectsDone) { projectsAfter = next(team.projects); projectsDone = !projectsAfter }
  } while (statesAfter || projectsAfter)
  const workspace = await withLinearAuthority(gql, ctx)<{ issueLabels: Page<LinearLabel> }>(ctx.credential.accessToken,
    WORKSPACE_LABELS_QUERY, undefined, { signal: ctx.signal })
  for (const label of workspace.issueLabels.nodes) labels.set(label.id, normaliseLinearLabel(label))
  return {
    states: [...states.values()].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
      .map((state) => ({ id: state.id, name: state.name, suggestedCategory: linearStateCategory(state.type) })),
    projects: [...projects.values()].map((project) => ({ id: project.id, name: project.name,
      archived: Boolean(project.archivedAt), ...(project.state ? { state: project.state } : {}) })),
    fields: [{ key: 'estimate', label: 'Estimate', type: 'number' }],
    labels: [...labels.values()],
    members: first.members.nodes.filter((member) => member.active).map((member) => ({
      externalUserId: member.id, displayName: member.name, ...(member.email ? { email: member.email } : {}),
    })),
  }
}
