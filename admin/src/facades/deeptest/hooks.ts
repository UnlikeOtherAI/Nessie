import { ApiClientError } from '@nessie/client-core'
import {
  DeepTestAccessResponseSchema,
  DeepTestFindingDetailSchema,
  DeepTestProjectDetailResponseSchema,
  DeepTestProjectsResponseSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import type {
  DeepTestReport,
  ReviewLaunchConfig,
  ReviewPartKind,
} from '../../lib/deep-test-model'
import { getBaseUrl } from '../../lib/api-client'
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

type ReportsResponse = {
  reports: DeepTestReport[]
}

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
      return state === 'preparing' || state === 'running' ? 15_000 : false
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
    { projectId: string; investigationId: string | null; jobId?: string | null; reviewStarted: boolean },
    {
      name: string
      host: 'git' | 'github' | 'gitlab'
      repository: string
      branch: string
      token?: string
      userIds: string[]
      tracks?: ReviewPartKind[]
      decepticon?: ReviewLaunchConfig['decepticon']
      scope?: ReviewLaunchConfig['scope']
    }
  >({
    mutationFn: (api, body) =>
      api.post<{ projectId: string; investigationId: string | null; jobId?: string | null; reviewStarted: boolean }>(
        '/api/v1/integrations/deeptest/projects',
        body,
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.projects })
    },
  })

export const useStartSecurityReview = (projectId: string) =>
  useApiMutation<{ investigationId: string; jobId?: string | null; status: string }, ReviewLaunchConfig | void>({
    mutationFn: (api, body) =>
      api.post<{ investigationId: string; jobId?: string | null; status: string }>(
        `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId)}/reviews`,
        body ?? {},
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.projects })
    },
  })

export const useControlSecurityReview = (projectId: string) =>
  useApiMutation<
    { review: unknown },
    { action: 'pause' | 'resume' | 'cancel' | 'retry-blocked'; track?: ReviewPartKind; reason?: string }
  >({
    mutationFn: (api, body) =>
      api.post<{ review: unknown }>(
        `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId)}/reviews/control`,
        body,
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.projects })
    },
  })

export const useRequestSecurityReport = (projectId: string) =>
  useApiMutation<
    ReportsResponse,
    { format: 'html' | 'json' | 'markdown' | 'pdf'; track?: ReviewPartKind }
  >({
    mutationFn: (api, body) =>
      api.post<ReportsResponse>(
        `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId)}/reports`,
        body,
      ),
    onSuccess: (_d, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
    },
  })

export const fetchSecurityReportContent = async (
  projectId: string,
  reportId: string,
  token: string | null,
): Promise<{ contentType: string; text: string }> => {
  const path = `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId)}/reports/${encodeURIComponent(reportId)}/content`
  const response = await fetch(`${getBaseUrl()}${path}`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!response.ok) {
    throw new Error(`Failed to load report (${response.status})`)
  }
  return {
    contentType: response.headers.get('content-type') ?? 'text/plain; charset=utf-8',
    text: await response.text(),
  }
}

export const downloadSecurityReport = async (
  projectId: string,
  reportId: string,
  token: string | null,
): Promise<void> => {
  const path = `/api/v1/integrations/deeptest/projects/${encodeURIComponent(projectId)}/reports/${encodeURIComponent(reportId)}/download`
  const response = await fetch(`${getBaseUrl()}${path}`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!response.ok) {
    throw new Error(`Failed to download report (${response.status})`)
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  const disposition = response.headers.get('content-disposition') ?? ''
  const filenameMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i) ?? disposition.match(/filename="?([^";]+)"?/i)
  link.download = filenameMatch?.[1] ? decodeURIComponent(filenameMatch[1]) : `deeptest-report-${reportId}`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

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
