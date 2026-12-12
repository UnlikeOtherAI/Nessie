import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import type { z } from 'zod'
import { useMutation } from '../../providers/useContentMutation'
import {
  ExecutorAccessChangeRequestSchema,
  ExecutorVerificationChallengeSchema,
  type ExecutorSsoVerification,
  ExecutorAccessChangeResponseSchema,
  ExecutorAvailabilityResponseSchema,
  ExecutorRunLaunchResponseSchema,
  ExecutorWorkspaceReviewRecordResponseSchema,
  ExecutorWorkspacePromotionRecordResponseSchema,
  OriginatingExecutorWorkspaceReviewRecordResponseSchema,
  PreparedExecutorWorkspacePromotionResponseSchema,
  PreparedExecutorAccessChangeResponseSchema,
  type ImplementedExecutorOperationKey,
  type ExecutorRecordResponse,
} from '@nessie/schemas'

import type { ApiClient } from '../../lib/api-client'
import { threadKeys } from '../threads/keys'
import { usePagedList, type PagedResponse } from '../pagination/usePagedList'
import { ExecutorListRecordSchema } from './computers'
import { executorKeys } from './keys'
import { ExecutorAccessViewWithLocalMcpSchema } from './local-mcp'
import { useApiClient } from '../../providers/ApiClientProvider'

export const useExecutors = (projectId?: string, enabled = true) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled,
    // A project switch must not show machines shared with the previous project.
    placeholderData: undefined,
    queryKey: projectId ? executorKeys.project(projectId) : executorKeys.all,
    // A GET begun before a heartbeat must not put stale presence back over it.
    structuralSharing: (oldData, newData) => {
      const previous = oldData as ExecutorRecordResponse[] | undefined
      return (newData as ExecutorRecordResponse[]).map((record) => {
        const current = previous?.find((entry) => entry.id === record.id)
        return current && current.updatedAt > record.updatedAt ? current : record
      })
    },
    queryFn: async () => ExecutorListRecordSchema.array().parse(
      await apiClient.get(projectId ? `/api/v1/executors?projectId=${projectId}` : '/api/v1/executors'),
    ),
  })
}

/**
 * The executor detail screen's first read, as a function so the row that
 * navigates there can prewarm it under the same key (navigation/prewarm.ts)
 * without spelling a second fetcher.
 */
export const fetchExecutorAccess = (apiClient: ApiClient, executorId: string) =>
  apiClient.get(`/api/v1/executors/${executorId}/access`, ExecutorAccessViewWithLocalMcpSchema)

export const useExecutorAccess = (executorId?: string) => {
  const apiClient = useApiClient()
  return useQuery({
    // Consent must never show permissions retained from a different machine.
    placeholderData: undefined,
    queryKey: executorKeys.access(executorId),
    // Parsed by the client, not here. A hand-rolled `.parse()` throws a bare
    // ZodError, and this screen has to tell two failures apart: a server that
    // could not be reached, and a server whose payload this build cannot read.
    // Only the second names "your Nessie is older than the API", and only the
    // client's own parse path reports it — as an ApiClientError carrying
    // `INVALID_RESPONSE`. The distinction is not hypothetical: an embedded
    // desktop shell is frozen at its build, so one additive server field
    // hid this executor's whole access surface behind a screen that said
    // "unknown" instead of saying the app was stale.
    queryFn: async () => fetchExecutorAccess(apiClient, executorId as string),
    enabled: Boolean(executorId),
  })
}

export const useExecutorWorkspaceReviews = (executorId?: string) => {
  const apiClient = useApiClient()
  return useQuery({
    placeholderData: keepPreviousData,
    queryKey: executorKeys.workspaceReviews(executorId),
    queryFn: async () => ExecutorWorkspaceReviewRecordResponseSchema.array().parse(
      await apiClient.get(`/api/v1/executors/${executorId}/workspace-reviews`),
    ),
    enabled: Boolean(executorId),
  })
}

export const useMyExecutorWorkspaceReviews = () => {
  const apiClient = useApiClient()
  return useQuery({
    queryKey: executorKeys.myWorkspaceReviews,
    queryFn: async () => OriginatingExecutorWorkspaceReviewRecordResponseSchema.array().parse(
      await apiClient.get('/api/v1/executors/executor-workspace-reviews/mine'),
    ),
  })
}

export const useExecutorWorkspacePromotion = (promotionId?: string) => {
  const apiClient = useApiClient()
  return useQuery({
    placeholderData: keepPreviousData,
    queryKey: executorKeys.workspacePromotion(promotionId),
    queryFn: async () => ExecutorWorkspacePromotionRecordResponseSchema.parse(
      await apiClient.get(`/api/v1/executors/executor-workspace-promotions/${promotionId}`),
    ),
    enabled: Boolean(promotionId),
    retry: false,
  })
}

export const useExecutorAccessChange = (accessChangeId?: string) => {
  const apiClient = useApiClient()
  return useQuery({
    // Each token approves one exact change; a previous change cannot stand in.
    placeholderData: undefined,
    queryKey: executorKeys.accessChange(accessChangeId),
    queryFn: async () => ExecutorAccessChangeResponseSchema.parse(
      await apiClient.get(`/api/v1/executors/executor-access-changes/${accessChangeId}`),
    ),
    enabled: Boolean(accessChangeId),
    retry: false,
  })
}

/**
 * Availability returns opaque, short-lived choices. The UI intentionally never
 * receives executor identities or another private scope's membership roster.
 */
export const useExecutorAvailability = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: async (input: {
      agentId: string
      operationKeys: ImplementedExecutorOperationKey[]
      projectId?: string
    }) => ExecutorAvailabilityResponseSchema.parse(
      await apiClient.post('/api/v1/executors/executor-availability', input),
    ),
  })
}

export const useLaunchExecutorRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: {
      agentId: string
      candidateHandle: string
      content: string
      operationKeys: ImplementedExecutorOperationKey[]
      creditBudgetIntent?: { limitCredits: string }
      threadId: string
    }) => ExecutorRunLaunchResponseSchema.parse(
      await apiClient.post(`/api/v1/executors/threads/${input.threadId}/executor-runs`, {
        agentId: input.agentId,
        candidateHandle: input.candidateHandle,
        content: input.content,
        operationKeys: input.operationKeys,
        ...(input.creditBudgetIntent ? { creditBudgetIntent: input.creditBudgetIntent } : {}),
      }),
    ),
    onSuccess: (_result, input) => {
      void queryClient.invalidateQueries({ queryKey: threadKeys.messages(input.threadId) })
    },
  })
}

export const usePrepareExecutorWorkspacePromotion = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: async (input: { reviewCommandId: string }) =>
      PreparedExecutorWorkspacePromotionResponseSchema.parse(
        await apiClient.post('/api/v1/executors/executor-workspace-promotions', input),
      ),
  })
}

export const useConfirmExecutorWorkspacePromotion = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { confirmationToken: string; currentPassword: string; promotionId: string }) =>
      apiClient.post(`/api/v1/executors/executor-workspace-promotions/${input.promotionId}/confirm`, {
        confirmationToken: input.confirmationToken,
        currentPassword: input.currentPassword,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: executorKeys.all })
    },
  })
}

export const useRejectExecutorWorkspacePromotion = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { confirmationToken: string; promotionId: string }) =>
      apiClient.post(`/api/v1/executors/executor-workspace-promotions/${input.promotionId}/reject`, {
        confirmationToken: input.confirmationToken,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: executorKeys.all })
    },
  })
}

export const usePrepareExecutorAccessChange = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (input: { change: unknown; executorId: string }) => {
      const change = ExecutorAccessChangeRequestSchema.parse(input.change)
      return PreparedExecutorAccessChangeResponseSchema.parse(
        await apiClient.post('/api/v1/executors/executor-access-changes', {
          executorId: input.executorId,
          change,
        }),
      )
    },
    onSuccess: (prepared) => {
      void queryClient.invalidateQueries({ queryKey: executorKeys.detail(prepared.executorId) })
    },
  })
}

export const useConfirmExecutorAccessChange = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: {
      accessChangeId: string
      confirmationToken: string
      currentPassword?: string
      ssoVerification?: ExecutorSsoVerification
    }) => apiClient.post(`/api/v1/executors/executor-access-changes/${input.accessChangeId}/confirm`, {
      confirmationToken: input.confirmationToken,
      ...(input.currentPassword ? { currentPassword: input.currentPassword } : {}),
      ...(input.ssoVerification ? { ssoVerification: input.ssoVerification } : {}),
    }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: executorKeys.all })
    },
  })
}

export const useStartExecutorVerification = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: async (input: { accessChangeId: string; confirmationToken: string }) =>
      ExecutorVerificationChallengeSchema.parse(await apiClient.post(
        `/api/v1/executors/executor-access-changes/${input.accessChangeId}/verification`,
        { confirmationToken: input.confirmationToken },
      )),
  })
}

export const useRejectExecutorAccessChange = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { accessChangeId: string; confirmationToken: string }) =>
      apiClient.post(`/api/v1/executors/executor-access-changes/${input.accessChangeId}/reject`, {
        confirmationToken: input.confirmationToken,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: executorKeys.all })
    },
  })
}

export type ExecutorListRecord = z.infer<typeof ExecutorListRecordSchema>

/** The Computers list: every computer the reader may use, a page at a time, each saying how they reach it. */
export const useExecutorList = (paramPrefix = '') => usePagedList<ExecutorListRecord>({ preferenceKey: 'computers', paramPrefix,
  path: '/api/v1/executors', queryKey: executorKeys.index, schema: ExecutorListRecordSchema.array(),
  params: { index: '1' }, scope: 'all',
  structuralSharing: (previous, next) => {
    const old = previous as PagedResponse<ExecutorListRecord[]> | undefined
    return { ...next, data: next.data.map((record) => {
      const current = old?.data.find((entry) => entry.id === record.id)
      return current && current.updatedAt > record.updatedAt ? current : record
    }) }
  },
})
