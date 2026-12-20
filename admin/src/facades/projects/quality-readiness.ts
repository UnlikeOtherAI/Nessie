import {
  ProjectQualityReadinessSchema,
  type ProjectCorrectionActionBody,
  type ProjectQualityReadiness,
  type UpdateProjectQualityReadinessBody,
} from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { projectKeys } from './keys'

export const useProjectQualityReadiness = (projectId: string | null | undefined, enabled = true) =>
  useApiQuery<ProjectQualityReadiness>({
    enabled: Boolean(projectId) && enabled,
    queryFn: (api) => api.get(`/api/v1/tasks/projects/${projectId}/quality-readiness`, ProjectQualityReadinessSchema),
    queryKey: projectKeys.qualityReadiness(projectId ?? ''),
    staleTime: 30_000,
  })

export const useUpdateProjectQualityReadiness = (projectId: string) =>
  useApiMutation<ProjectQualityReadiness, UpdateProjectQualityReadinessBody>({
    mutationFn: (api, patch) =>
      api.put(`/api/v1/tasks/projects/${projectId}/quality-readiness`, patch, undefined, ProjectQualityReadinessSchema),
    onSuccess: (updated, _vars, { queryClient }) => {
      queryClient.setQueryData(projectKeys.qualityReadiness(projectId), updated)
    },
  })

export const useResolveProjectCorrection = (projectId: string) =>
  useApiMutation<ProjectQualityReadiness, ProjectCorrectionActionBody & { thoughtId: string }>({
    mutationFn: (api, { thoughtId, ...body }) =>
      api.post(
        `/api/v1/tasks/projects/${projectId}/corrections/${encodeURIComponent(thoughtId)}`,
        body,
        undefined,
        ProjectQualityReadinessSchema,
      ),
    onSuccess: (updated, _vars, { queryClient }) => {
      queryClient.setQueryData(projectKeys.qualityReadiness(projectId), updated)
    },
  })
