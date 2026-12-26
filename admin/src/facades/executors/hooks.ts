import type { z } from 'zod'
import {
  ExecutorAccessChangeRequestSchema,
  ExecutorVerificationChallengeSchema,
  type ExecutorSsoVerification,
  ExecutorAccessChangeResponseSchema,
  ExecutorAvailabilityResponseSchema,
  ExecutorRunLaunchResponseSchema,
  ExecutorWorkspaceReviewRecordResponseSchema,
  ExecutorWorkspacePromotionReviewSchema,
  OriginatingExecutorWorkspaceReviewRecordResponseSchema,
  PreparedExecutorWorkspacePromotionResponseSchema,
  PreparedExecutorAccessChangeResponseSchema,
  type ImplementedExecutorOperationKey,
  type ExecutorRecordResponse,
} from '@nessie/schemas'

import type { ApiClient } from '../../lib/api-client'
import { withQueryParams } from '../../lib/url'
import { threadKeys } from '../threads/keys'
import { usePagedList, type PagedResponse } from '../pagination/usePagedList'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { ExecutorListRecordSchema } from './computers'
import { executorKeys } from './keys'
import { ExecutorAccessViewWithLocalMcpSchema } from './local-mcp'

export const useExecutors = (projectId?: string, enabled = true) =>
  useApiQuery({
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
    queryFn: async (apiClient) => ExecutorListRecordSchema.array().parse(
      await apiClient.get(withQueryParams('/api/v1/executors', { projectId })),
    ),
  })

/**
 * The executor detail screen's first read, as a function so the row that
 * navigates there can prewarm it under the same key (navigation/prewarm.ts)
 * without spelling a second fetcher.
 */
export const fetchExecutorAccess = (apiClient: ApiClient, executorId: string) =>
  apiClient.get(`/api/v1/executors/${executorId}/access`, ExecutorAccessViewWithLocalMcpSchema)

export const useExecutorAccess = (executorId?: string) =>
  useApiQuery({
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
    queryFn: async (apiClient) => fetchExecutorAccess(apiClient, executorId as string),
    enabled: Boolean(executorId),
  })

export const useExecutorWorkspaceReviews = (executorId?: string) =>
  useApiQuery({
    keepPrevious: true,
    queryKey: executorKeys.workspaceReviews(executorId),
    queryFn: async (apiClient) => ExecutorWorkspaceReviewRecordResponseSchema.array().parse(
      await apiClient.get(`/api/v1/executors/${executorId}/workspace-reviews`),
    ),
    enabled: Boolean(executorId),
  })

export const useMyExecutorWorkspaceReviews = () =>
  useApiQuery({
    queryKey: executorKeys.myWorkspaceReviews,
    queryFn: async (apiClient) => OriginatingExecutorWorkspaceReviewRecordResponseSchema.array().parse(
      await apiClient.get('/api/v1/executors/executor-workspace-reviews/mine'),
    ),
  })

export const useExecutorWorkspacePromotion = (promotionId?: string) =>
  useApiQuery({
    // Each token applies one exact draft; a previous promotion cannot stand in.
    placeholderData: undefined,
    queryKey: executorKeys.workspacePromotion(promotionId),
    queryFn: async (apiClient) => ExecutorWorkspacePromotionReviewSchema.parse(
      await apiClient.get(`/api/v1/executors/executor-workspace-promotions/${promotionId}`),
    ),
    enabled: Boolean(promotionId),
    retry: false,
  })

export const useExecutorAccessChange = (accessChangeId?: string) =>
  useApiQuery({
    // Each token approves one exact change; a previous change cannot stand in.
    placeholderData: undefined,
    queryKey: executorKeys.accessChange(accessChangeId),
    queryFn: async (apiClient) => ExecutorAccessChangeResponseSchema.parse(
      await apiClient.get(`/api/v1/executors/executor-access-changes/${accessChangeId}`),
    ),
    enabled: Boolean(accessChangeId),
    retry: false,
  })

/**
 * Availability returns opaque, short-lived choices. The UI intentionally never
 * receives executor identities or another private scope's membership roster.
 */
export const useExecutorAvailability = () =>
  useApiMutation({
    mutationFn: async (
      apiClient,
      input: {
        agentId: string
        operationKeys: ImplementedExecutorOperationKey[]
        projectId?: string
      },
    ) => ExecutorAvailabilityResponseSchema.parse(
      await apiClient.post('/api/v1/executors/executor-availability', input),
    ),
  })

export const useLaunchExecutorRun = () =>
  useApiMutation({
    mutationFn: async (
      apiClient,
      input: {
        agentId: string
        candidateHandle: string
        content: string
        operationKeys: ImplementedExecutorOperationKey[]
        creditBudgetIntent?: { limitCredits: string }
        threadId: string
      },
    ) => ExecutorRunLaunchResponseSchema.parse(
      await apiClient.post(`/api/v1/executors/threads/${input.threadId}/executor-runs`, {
        agentId: input.agentId,
        candidateHandle: input.candidateHandle,
        content: input.content,
        operationKeys: input.operationKeys,
        ...(input.creditBudgetIntent ? { creditBudgetIntent: input.creditBudgetIntent } : {}),
      }),
    ),
    invalidate: (_result, input) => [threadKeys.messages(input.threadId)],
  })

export const usePrepareExecutorWorkspacePromotion = () =>
  useApiMutation({
    mutationFn: async (apiClient, input: { reviewCommandId: string }) =>
      PreparedExecutorWorkspacePromotionResponseSchema.parse(
        await apiClient.post('/api/v1/executors/executor-workspace-promotions', input),
      ),
  })

export const useConfirmExecutorWorkspacePromotion = () =>
  useApiMutation({
    invalidate: [executorKeys.all],
    mutationFn: (
      apiClient,
      input: {
        confirmationToken: string
        currentPassword?: string
        promotionId: string
        ssoVerification?: ExecutorSsoVerification
      },
    ) => apiClient.post(`/api/v1/executors/executor-workspace-promotions/${input.promotionId}/confirm`, {
      confirmationToken: input.confirmationToken,
      ...(input.currentPassword ? { currentPassword: input.currentPassword } : {}),
      ...(input.ssoVerification ? { ssoVerification: input.ssoVerification } : {}),
    }),
  })

export const useRejectExecutorWorkspacePromotion = () =>
  useApiMutation({
    invalidate: [executorKeys.all],
    mutationFn: (apiClient, input: { confirmationToken: string; promotionId: string }) =>
      apiClient.post(`/api/v1/executors/executor-workspace-promotions/${input.promotionId}/reject`, {
        confirmationToken: input.confirmationToken,
      }),
  })

export const usePrepareExecutorAccessChange = () =>
  useApiMutation({
    mutationFn: async (apiClient, input: { change: unknown; executorId: string }) => {
      const change = ExecutorAccessChangeRequestSchema.parse(input.change)
      return PreparedExecutorAccessChangeResponseSchema.parse(
        await apiClient.post('/api/v1/executors/executor-access-changes', {
          executorId: input.executorId,
          change,
        }),
      )
    },
    invalidate: (prepared) => [executorKeys.detail(prepared.executorId)],
  })

export const useConfirmExecutorAccessChange = () =>
  useApiMutation({
    invalidate: [executorKeys.all],
    mutationFn: (
      apiClient,
      input: {
        accessChangeId: string
        confirmationToken: string
        currentPassword?: string
        ssoVerification?: ExecutorSsoVerification
      },
    ) => apiClient.post(`/api/v1/executors/executor-access-changes/${input.accessChangeId}/confirm`, {
      confirmationToken: input.confirmationToken,
      ...(input.currentPassword ? { currentPassword: input.currentPassword } : {}),
      ...(input.ssoVerification ? { ssoVerification: input.ssoVerification } : {}),
    }),
  })

/** The prepared change a sign-in code is asked for. */
export type ExecutorVerificationTarget = { accessChangeId: string } | { promotionId: string }

const verificationPath = (target: ExecutorVerificationTarget): string => 'promotionId' in target
  ? `/api/v1/executors/executor-workspace-promotions/${target.promotionId}/verification`
  : `/api/v1/executors/executor-access-changes/${target.accessChangeId}/verification`

export const useStartExecutorVerification = () =>
  useApiMutation({
    mutationFn: async (apiClient, input: { confirmationToken: string; target: ExecutorVerificationTarget }) =>
      ExecutorVerificationChallengeSchema.parse(await apiClient.post(
        verificationPath(input.target), { confirmationToken: input.confirmationToken },
      )),
  })

export const useRejectExecutorAccessChange = () =>
  useApiMutation({
    invalidate: [executorKeys.all],
    mutationFn: (apiClient, input: { accessChangeId: string; confirmationToken: string }) =>
      apiClient.post(`/api/v1/executors/executor-access-changes/${input.accessChangeId}/reject`, {
        confirmationToken: input.confirmationToken,
      }),
  })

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
