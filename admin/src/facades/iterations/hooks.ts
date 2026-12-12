import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { projectKeys } from '../projects/keys'
import { refreshProjectAdministrationAfterForbidden } from '../projects/administration'
import { taskKeys } from '../tasks/keys'
import { iterationKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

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

export const useProjectInsights = (projectId?: string) => {
  const apiClient = useApiClient()
  return useQuery<ProjectInsights>({
    placeholderData: keepPreviousData,
    queryKey: projectKeys.insights(projectId ?? ''),
    queryFn: () => apiClient.get(`/api/v1/tasks/projects/${projectId}/insights`),
    enabled: Boolean(projectId),
  })
}

export const useIterations = (projectId?: string) => {
  const apiClient = useApiClient()
  return useQuery<Iteration[]>({
    placeholderData: keepPreviousData,
    queryKey: iterationKeys.forProject(projectId ?? ''),
    queryFn: () => apiClient.get(`/api/v1/tasks/projects/${projectId}/iterations`),
    enabled: Boolean(projectId),
  })
}

export const useCreateIteration = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateIterationInput) =>
      apiClient.post<Iteration>(`/api/v1/tasks/projects/${projectId}/iterations`, input),
    onError: (error) => refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: iterationKeys.forProject(projectId) }),
  })
}

export const useUpdateIteration = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string } & UpdateIterationInput) => {
      const { id, ...body } = input
      return apiClient.patch<Iteration>(`/api/v1/tasks/iterations/${id}`, body)
    },
    onError: (error) => refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iterationKeys.forProject(projectId) })
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
    },
  })
}

export const useDeleteIteration = (projectId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (iterationId: string) =>
      apiClient.delete<{ ok: true }>(`/api/v1/tasks/iterations/${iterationId}`),
    onError: (error) => refreshProjectAdministrationAfterForbidden(queryClient, projectId, error),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: iterationKeys.forProject(projectId) })
      void queryClient.invalidateQueries({ queryKey: taskKeys.all })
    },
  })
}
