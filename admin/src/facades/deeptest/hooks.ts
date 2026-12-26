import { ApiClientError } from '@nessie/client-core'
import {
  DeepTestAccessResponseSchema,
  DeepTestFindingDetailSchema,
  DeepTestProjectDetailResponseSchema,
  DeepTestProjectsResponseSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { deepTestKeys } from './keys'

export type DeepTestAccessPayload = z.infer<typeof DeepTestAccessResponseSchema>
export type DeepTestProjectsPayload = z.infer<typeof DeepTestProjectsResponseSchema>
export type DeepTestProjectDetailPayload = z.infer<typeof DeepTestProjectDetailResponseSchema>

const FindingPageResponseSchema = z.object({
  finding: DeepTestFindingDetailSchema,
  projectName: z.string(),
  commit: z.string(),
})
export type DeepTestFindingPagePayload = z.infer<typeof FindingPageResponseSchema>

export const useDeepTestAccess = (enabled = true) =>
  useApiQuery<DeepTestAccessPayload>({
    enabled,
    queryFn: (api) => api.get('/api/v1/integrations/deeptest/access', DeepTestAccessResponseSchema),
    queryKey: deepTestKeys.access,
    // The API client already tried session renewal. A final refusal must not
    // start a second renewal cycle before the access screen can respond.
    retry: (count, error) => count < 1 && !(error instanceof ApiClientError && [401, 403].includes(error.status)),
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  })

export const useDeepTestProjects = (enabled = true) =>
  useApiQuery<DeepTestProjectsPayload>({
    enabled,
    queryFn: (api) => api.get('/api/v1/integrations/deeptest/projects', DeepTestProjectsResponseSchema),
    queryKey: deepTestKeys.projects,
    refetchInterval: (query) => {
      const active = query.state.data?.projects.some(
        (p) => p.review?.state === 'preparing' || p.review?.state === 'running',
      )
      return active ? 10_000 : false
    },
    refetchOnWindowFocus: true,
    retry: false,
    staleTime: 10_000,
  })

export const useDeepTestProjectDetail = (projectId: string | undefined, enabled = true) =>
  useApiQuery<DeepTestProjectDetailPayload>({
    enabled: enabled && Boolean(projectId),
    queryFn: (api) =>
      api.get(
        `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId!)}`,
        DeepTestProjectDetailResponseSchema,
      ),
    queryKey: deepTestKeys.project(projectId ?? ''),
    refetchInterval: (query) => {
      const state = query.state.data?.project.review?.state
      return state === 'preparing' || state === 'running' ? 10_000 : false
    },
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  })

export const useDeepTestFinding = (
  projectId: string | undefined,
  findingId: string | undefined,
  enabled = true,
) =>
  useApiQuery<DeepTestFindingPagePayload>({
    enabled: enabled && Boolean(projectId) && Boolean(findingId),
    queryFn: (api) =>
      api.get(
        `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId!)}/findings/${encodeURIComponent(findingId!)}`,
        FindingPageResponseSchema,
      ),
    queryKey: deepTestKeys.finding(projectId ?? '', findingId ?? ''),
    staleTime: 15_000,
  })

export const useStartDeepTestKyc = () =>
  useApiMutation<{ sessionId: string; url: string; status: string }, { returnUrl: string }>({
    mutationFn: (api, body) =>
      api.post<{ sessionId: string; url: string; status: string }>(
        '/api/v1/integrations/deeptest/kyc/start',
        body,
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.all })
    },
  })

export const useRefreshDeepTestKyc = () =>
  useApiMutation<DeepTestAccessPayload, void>({
    mutationFn: (api) =>
      api.post<DeepTestAccessPayload>('/api/v1/integrations/deeptest/kyc/refresh', {}),
    onSuccess: (data, _v, { queryClient }) => {
      queryClient.setQueryData(deepTestKeys.access, data)
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.projects })
    },
  })

export const useSignDeepTestAgreement = () =>
  useApiMutation<DeepTestAccessPayload, { role: string; version: string }>({
    mutationFn: (api, body) =>
      api.post<DeepTestAccessPayload>('/api/v1/integrations/deeptest/agreement/sign', body),
    onSuccess: (data, _v, { queryClient }) => {
      queryClient.setQueryData(deepTestKeys.access, data)
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.projects })
    },
  })

export const useAskDeepTestSigner = () =>
  useApiMutation<DeepTestAccessPayload, { userId: string }>({
    mutationFn: (api, body) =>
      api.post<DeepTestAccessPayload>('/api/v1/integrations/deeptest/agreement/ask', body),
    onSuccess: (data, _v, { queryClient }) => {
      queryClient.setQueryData(deepTestKeys.access, data)
    },
  })

export const useCreateSecurityProject = () =>
  useApiMutation<
    { projectId: string; investigationId: string | null; reviewStarted: boolean },
    {
      name: string
      host: 'git' | 'github' | 'gitlab'
      repository: string
      branch: string
      token?: string
      userIds: string[]
    }
  >({
    mutationFn: (api, body) =>
      api.post<{ projectId: string; investigationId: string | null; reviewStarted: boolean }>(
        '/api/v1/integrations/deeptest/projects',
        body,
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.projects })
    },
  })

export const useStartSecurityReview = (projectId: string) =>
  useApiMutation<{ investigationId: string; status: string }, void>({
    mutationFn: (api) =>
      api.post<{ investigationId: string; status: string }>(
        `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId)}/reviews`,
        {},
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.projects })
    },
  })

export const useEnsureSecurityFindingTicket = (projectId: string, findingId: string) =>
  useApiMutation<{ taskId: string; key: string; boardPath: string }, void>({
    mutationFn: (api) =>
      api.post<{ taskId: string; key: string; boardPath: string }>(
        `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId)}/findings/${encodeURIComponent(findingId)}/ticket`,
        {},
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.finding(projectId, findingId) })
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
    },
  })

export const useAddSecurityProjectMember = (projectId: string) =>
  useApiMutation<{ ok: boolean }, { userId: string }>({
    mutationFn: (api, body) =>
      api.post<{ ok: boolean }>(
        `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId)}/members`,
        body,
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.projects })
    },
  })

export const useRemoveSecurityProjectMember = (projectId: string) =>
  useApiMutation<{ ok: boolean }, { userId: string }>({
    mutationFn: (api, { userId }) =>
      api.delete<{ ok: boolean }>(
        `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`,
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.projects })
    },
  })
