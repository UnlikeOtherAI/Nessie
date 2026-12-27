import {
  DeepTestFindingResponseSchema,
  DeepTestImportFindingsResponseSchema,
  DeepTestInferenceResponseSchema,
  DeepTestProjectDetailResponseSchema,
  type DeepTestGroupBy,
} from '@nessie/schemas'
import type { QueryClient } from '@tanstack/react-query'
import type { z } from 'zod'

import { getBaseUrl } from '../../lib/api-client'
import type {
  DeepTestReport, InferenceOption, RepositoryInput, ReviewLaunchConfig, ReviewPartKind,
} from '../../lib/deep-test-model'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { deepTestKeys } from './keys'

/** Reviews of a project, whether it is a security project or an ordinary one with its architecture reviewed. */
export type ReviewDetailPayload = z.infer<typeof DeepTestProjectDetailResponseSchema>
export type FindingPagePayload = z.infer<typeof DeepTestFindingResponseSchema>

const PROJECTS = '/api/v1/integrations/deeptest/projects'
const projectApi = (projectId: string, path = ''): string => `${PROJECTS}/${encodeURIComponent(projectId)}${path}`
const reviewQuery = (reviewId: string | null): string => reviewId ? `?reviewId=${encodeURIComponent(reviewId)}` : ''

/** What a change to one project's reviews leaves out of date: its own page and the lists it is in. */
const reread = (queryClient: QueryClient, projectId: string): void => {
  void queryClient.invalidateQueries({ queryKey: deepTestKeys.project(projectId) })
  void queryClient.invalidateQueries({ exact: true, queryKey: deepTestKeys.projects })
}

/** The project's reviews and what one of them found: the latest unless `reviewId` names another. */
export const useReviewDetail = (projectId: string | undefined, reviewId: string | null, enabled = true) =>
  useApiQuery<ReviewDetailPayload>({
    enabled: enabled && Boolean(projectId),
    queryFn: (api) => api.get(`${projectApi(projectId!)}${reviewQuery(reviewId)}`, DeepTestProjectDetailResponseSchema),
    queryKey: deepTestKeys.review(projectId ?? '', reviewId),
    refetchInterval: (query) => {
      const state = query.state.data?.project.review?.state
      return state === 'preparing' || state === 'running' ? 15_000 : false
    },
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  })

export const useReviewFinding = (projectId: string | undefined, findingId: string | undefined, enabled = true) =>
  useApiQuery<FindingPagePayload>({
    enabled: enabled && Boolean(projectId) && Boolean(findingId),
    queryFn: (api) =>
      api.get(projectApi(projectId!, `/findings/${encodeURIComponent(findingId!)}`), DeepTestFindingResponseSchema),
    queryKey: deepTestKeys.finding(projectId ?? '', findingId ?? ''),
    staleTime: 15_000,
  })

/** Where a review's AI can run. */
export const useReviewInference = (enabled = true) =>
  useApiQuery<{ options: InferenceOption[] }>({
    enabled,
    queryFn: (api) => api.get('/api/v1/integrations/deeptest/inference', DeepTestInferenceResponseSchema),
    queryKey: deepTestKeys.inference,
    staleTime: 60_000,
  })

export const useStartReview = (projectId: string) =>
  useApiMutation<{ investigationId: string; jobId?: string | null; status: string }, ReviewLaunchConfig>({
    mutationFn: (api, body) =>
      api.post<{ investigationId: string; jobId?: string | null; status: string }>(projectApi(projectId, '/reviews'), body),
    onSuccess: (_d, _v, { queryClient }) => reread(queryClient, projectId),
  })

export const useControlReview = (projectId: string) =>
  useApiMutation<
    { review: unknown },
    { action: 'pause' | 'resume' | 'cancel' | 'retry-blocked'; track?: ReviewPartKind; reason?: string }
  >({
    mutationFn: (api, body) => api.post<{ review: unknown }>(projectApi(projectId, '/reviews/control'), body),
    onSuccess: (_d, _v, { queryClient }) => reread(queryClient, projectId),
  })

export const useSetReviewRepository = (projectId: string) =>
  useApiMutation<unknown, RepositoryInput>({
    mutationFn: (api, body) => api.put<unknown>(projectApi(projectId, '/repository'), body),
    onSuccess: (_d, _v, { queryClient }) => reread(queryClient, projectId),
  })

/** As many findings as one request may name. */
const FINDINGS_LIMIT = 2000

const inRequests = (findingIds: readonly string[]): string[][] =>
  Array.from({ length: Math.ceil(findingIds.length / FINDINGS_LIMIT) },
    (_, index) => findingIds.slice(index * FINDINGS_LIMIT, (index + 1) * FINDINGS_LIMIT))

export type ImportFindingsInput = {
  boardId?: string
  epicTitles: Record<string, string>
  findingIds: string[]
  groupBy: DeepTestGroupBy
  /** Hears after each batch how many tickets there are so far. */
  onProgress?: (made: number) => void
}
export type ImportedFindings = { boardPath: string; epics: number; tickets: number }

/**
 * Makes tickets of findings until none is left. The server makes a batch for each request and says how many
 * remain; a finding that already has a ticket is never given another, so sending the same ones again is safe.
 */
export const importFindings = async (
  send: (body: Omit<ImportFindingsInput, 'onProgress'>) => Promise<unknown>,
  { findingIds, onProgress, ...input }: ImportFindingsInput,
): Promise<ImportedFindings> => {
  const epics = new Set<string>()
  let boardPath = ''
  let tickets = 0
  for (const part of inRequests(findingIds)) {
    let left = Number.POSITIVE_INFINITY
    while (left > 0) {
      const batch = DeepTestImportFindingsResponseSchema.parse(await send({ ...input, findingIds: part }))
      // A server that makes no headway would otherwise be asked for ever.
      if (batch.remaining >= left) throw new Error('The import made no progress.')
      left = batch.remaining
      boardPath = batch.boardPath
      tickets += batch.tickets.length
      for (const epic of batch.epics) epics.add(epic.taskId)
      onProgress?.(tickets)
    }
  }
  return { boardPath, epics: epics.size, tickets }
}

export const useImportFindings = (projectId: string) =>
  useApiMutation<ImportedFindings, ImportFindingsInput>({
    mutationFn: (api, input) =>
      importFindings((body) => api.post<unknown>(projectApi(projectId, '/findings/import'), body), input),
    onSettled: (_d, _e, _v, { queryClient }) => reread(queryClient, projectId),
  })

/** Puts findings aside, or takes that back. */
export const useIgnoreFindings = (projectId: string) =>
  useApiMutation<{ changed: number }, { findingIds: string[]; ignored: boolean }>({
    mutationFn: async (api, { findingIds, ignored }) => {
      let changed = 0
      for (const part of inRequests(findingIds)) {
        const done = await api.post<{ changed: number }>(projectApi(projectId, '/findings/ignore'), { findingIds: part, ignored })
        changed += done.changed
      }
      return { changed }
    },
    onSettled: (_d, _e, _v, { queryClient }) => reread(queryClient, projectId),
  })

/** The ticket of one finding, made now if it has none. */
export const useEnsureFindingTicket = (projectId: string, findingId: string) =>
  useApiMutation<{ taskId: string; key: string; boardPath: string }, void>({
    mutationFn: (api) =>
      api.post<{ taskId: string; key: string; boardPath: string }>(
        projectApi(projectId, `/findings/${encodeURIComponent(findingId)}/ticket`), {},
      ),
    onSuccess: (_d, _v, { queryClient }) => reread(queryClient, projectId),
  })

export const useRequestReviewReport = (projectId: string, reviewId: string | null) =>
  useApiMutation<{ reports: DeepTestReport[] }, { format: 'html' | 'json' | 'markdown' | 'pdf'; track?: ReviewPartKind }>({
    mutationFn: (api, body) =>
      api.post<{ reports: DeepTestReport[] }>(projectApi(projectId, '/reports'), { ...body, ...(reviewId ? { reviewId } : {}) }),
    onSuccess: (_d, _v, { queryClient }) => reread(queryClient, projectId),
  })

type ReportAddress = { projectId: string; reportId: string; reviewId: string | null; token: string | null }

const fetchReport = async ({ projectId, reportId, reviewId, token }: ReportAddress, mode: 'content' | 'download') => {
  const path = projectApi(projectId, `/reports/${encodeURIComponent(reportId)}/${mode}${reviewQuery(reviewId)}`)
  const response = await fetch(`${getBaseUrl()}${path}`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!response.ok) throw new Error(`Failed to load report (${response.status})`)
  return response
}

export const fetchReviewReport = async (address: ReportAddress): Promise<{ contentType: string; text: string }> => {
  const response = await fetchReport(address, 'content')
  return {
    contentType: response.headers.get('content-type') ?? 'text/plain; charset=utf-8',
    text: await response.text(),
  }
}

export const downloadReviewReport = async (address: ReportAddress): Promise<void> => {
  const response = await fetchReport(address, 'download')
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  const disposition = response.headers.get('content-disposition') ?? ''
  const filenameMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i) ?? disposition.match(/filename="?([^";]+)"?/i)
  link.download = filenameMatch?.[1] ? decodeURIComponent(filenameMatch[1]) : `deeptest-report-${address.reportId}`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
