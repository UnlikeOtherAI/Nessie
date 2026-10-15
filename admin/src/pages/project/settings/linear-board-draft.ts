import type { LinearBoardSetupRecord, PutLinearBoardConfigBody } from '@nessie/schemas'

export type LinearDestinationDraft = PutLinearBoardConfigBody['fallback']
export type LinearRouteDraft = LinearDestinationDraft & {
  externalProjectId: string
  externalProjectName: string
  inactive: boolean
  selected: boolean
}
export type LinearBoardDraft = {
  aggregate: LinearDestinationDraft
  fallback: LinearDestinationDraft
  routes: LinearRouteDraft[]
  scope: 'team' | 'projects'
}

/** New destinations default to separate boards; retained inactive routes keep their historical homes. */
export const createLinearBoardDraft = (
  setup: LinearBoardSetupRecord, projectId: string, names: { aggregate: string; fallback: string },
): LinearBoardDraft => {
  const config = setup.configuration
  const destination = (name: string, boardId?: string): LinearDestinationDraft => {
    const board = setup.boards.find(candidate => candidate.id === boardId)
    return { projectId: board?.projectId ?? projectId, boardId: board?.id ?? null, name: board?.name ?? name }
  }
  const retained = config?.projectRoutes ?? []
  const active = setup.projects.filter(project => !project.archived && project.state === 'started')
  const candidates = [...active, ...retained.filter(route =>
    !active.some(project => project.id === route.externalProjectId))
    .map(route => ({ id: route.externalProjectId, name: route.externalProjectName, archived: true }))]
  return {
    aggregate: destination(names.aggregate, config?.aggregateBoardId),
    fallback: destination(names.fallback, config?.fallback.boardId),
    scope: config?.projectIds ? 'projects' : 'team',
    routes: candidates.map(project => {
      const saved = retained.find(route => route.externalProjectId === project.id)
      return { ...destination(project.name, saved?.boardId),
        externalProjectId: project.id, externalProjectName: project.name,
        inactive: project.archived || !active.some(candidate => candidate.id === project.id),
        selected: config?.projectIds ? config.projectIds.includes(project.id) : true }
    }),
  }
}

export const linearBoardDraftBody = (draft: LinearBoardDraft): PutLinearBoardConfigBody => {
  const routes = draft.routes.filter(route => route.inactive || draft.scope === 'team' || route.selected)
  return {
    aggregate: draft.aggregate,
    fallback: draft.fallback,
    projectIds: draft.scope === 'team' ? null : draft.routes.filter(route => route.selected)
      .map(route => route.externalProjectId),
    projectRoutes: routes.map(({ externalProjectId, projectId, boardId, name }) =>
      ({ externalProjectId, projectId, boardId, name })),
  }
}

export const linearBoardDraftReady = (draft: LinearBoardDraft): boolean => {
  const body = linearBoardDraftBody(draft)
  const destinations = [body.aggregate, body.fallback, ...body.projectRoutes]
  const boards = destinations.flatMap(destination => destination.boardId ? [destination.boardId] : [])
  return (body.projectIds === null || body.projectIds.length > 0)
    && destinations.every(destination => Boolean(destination.projectId && destination.name.trim()))
    && new Set(boards).size === boards.length
}
