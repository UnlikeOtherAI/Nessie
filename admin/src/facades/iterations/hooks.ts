import { projectKeys } from '../projects/keys'
import { refreshProjectAdministrationAfterForbidden } from '../projects/administration'
import { taskKeys } from '../tasks/keys'
import { iterationKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export type IterationStatus = 'planned' | 'active' | 'completed'

export type Iteration = {
  id: string
  projectId: string
  name: string
  goal: string | null
  status: IterationStatus
  startDate: string | null
  endDate: string | null
  capacity: number | null
  position: number
  completedAt: string | null
  taskCount: number
  pointsTotal: number
  pointsDone: number
}

export type CreateIterationInput = {
  name: string
  goal?: string
  startDate?: string
  endDate?: string
  capacity?: number
}

export type UpdateIterationInput = {
  name?: string
  goal?: string | null
  startDate?: string | null
  endDate?: string | null
  capacity?: number | null
  action?: 'start' | 'complete'
}

export type ProjectInsights = {
  velocity: { iterationId: string; name: string; points: number }[]
  burndown: {
    iterationId: string
    name: string
    totalPoints: number
    days: { date: string; remaining: number; ideal: number }[]
  } | null
}

export const useProjectInsights = (projectId?: string) =>
  useApiQuery<ProjectInsights>({
    enabled: Boolean(projectId),
    keepPrevious: true,
    path: `/api/v1/tasks/projects/${projectId}/insights`,
    queryKey: projectKeys.insights(projectId ?? ''),
  })

export const useIterations = (projectId?: string) =>
  useApiQuery<Iteration[]>({
    enabled: Boolean(projectId),
    keepPrevious: true,
    path: `/api/v1/tasks/projects/${projectId}/iterations`,
    queryKey: iterationKeys.forProject(projectId ?? ''),
  })

export const useCreateIteration = (projectId: string) =>
  useApiMutation<Iteration, CreateIterationInput>({
    waitForInvalidation: true,
    invalidate: [iterationKeys.forProject(projectId)],
    mutationFn: (api, input) => api.post(`/api/v1/tasks/projects/${projectId}/iterations`, input),
    onError: (error, _vars, { queryClient }) =>
      refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
  })

export const useUpdateIteration = (projectId: string) =>
  useApiMutation<Iteration, { id: string } & UpdateIterationInput>({
    invalidate: [iterationKeys.forProject(projectId), taskKeys.all],
    mutationFn: (api, { id, ...body }) => api.patch(`/api/v1/tasks/iterations/${id}`, body),
    onError: (error, _vars, { queryClient }) =>
      refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
  })

export const useDeleteIteration = (projectId: string) =>
  useApiMutation<{ ok: true }, string>({
    invalidate: [iterationKeys.forProject(projectId), taskKeys.all],
    mutationFn: (api, iterationId) => api.delete(`/api/v1/tasks/iterations/${iterationId}`),
    onError: (error, _vars, { queryClient }) =>
      refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
  })
