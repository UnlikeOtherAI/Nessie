import type { QueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { ApiClientError } from '@nessie/client-core'
import {
  DEEP_WATER_BRIEF_ERROR_CODES,
  DeepWaterBriefViewSchema,
  DeepWaterResearchRunViewSchema,
  type CreateDeepWaterBriefRequest,
  type DeepWaterBriefReplyRequest,
  type DeepWaterBriefView,
  type DeepWaterResearchRunView,
  type IntegratedProductResponse,
  type StartDeepWaterBriefRequest,
} from '@nessie/schemas'
import { appKeys } from '../apps/keys'
import { deepWaterAgentAccessKeyPrefix, integratedProductsKeyPrefix } from '../integrations/keys'
import { useApiMutation } from '../shared/api-hooks'
import { RESEARCH_RUNS_PATH, researchRunPath, useDeepWaterViewerScope } from './hooks'
import { deepWaterKeys } from './keys'

export const newResearchActionId = (): string => crypto.randomUUID()

const onDeepWaterActionError = (
  error: unknown, _variables: unknown, { queryClient }: { queryClient: QueryClient }
): void => {
  if (!(error instanceof ApiClientError)) return
  if (error.code === 'INVALID_RESPONSE') {
    console.error('[deep-water] a research action was accepted but its answer did not match the contract', error.details)
  }
  if (error.code === DEEP_WATER_BRIEF_ERROR_CODES.NOT_READY) {
    void queryClient.invalidateQueries({ queryKey: integratedProductsKeyPrefix })
  }
}

export const briefWithRunView = (brief: DeepWaterBriefView, run: DeepWaterResearchRunView): DeepWaterBriefView =>
  brief.id === run.id ? { ...brief, ...run } : brief

export const useCreateResearchBrief = () => {
  const scope = useDeepWaterViewerScope()
  return useApiMutation<DeepWaterBriefView, CreateDeepWaterBriefRequest>({
    invalidateOnSettled: [deepWaterKeys.lists],
    mutationFn: (api, input) => api.post(RESEARCH_RUNS_PATH, input, undefined, DeepWaterBriefViewSchema),
    onError: onDeepWaterActionError,
    onSuccess: (brief, _input, { queryClient }) => {
      if (scope) queryClient.setQueryData(deepWaterKeys.brief(brief.id, scope), brief)
    },
  })
}

export const useReplyToResearchBrief = (runId: string) => {
  const scope = useDeepWaterViewerScope()
  return useApiMutation<DeepWaterBriefView, DeepWaterBriefReplyRequest>({
    mutationFn: (api, input) => api.post(`${researchRunPath(runId)}/messages`, input, undefined, DeepWaterBriefViewSchema),
    onError: onDeepWaterActionError,
    onSuccess: (brief, _input, { queryClient }) => {
      if (scope) queryClient.setQueryData(deepWaterKeys.brief(runId, scope), brief)
      void queryClient.invalidateQueries({ queryKey: deepWaterKeys.run(runId) })
    },
  })
}

export const useStartResearchBrief = (runId: string) => {
  const scope = useDeepWaterViewerScope()
  return useApiMutation<DeepWaterResearchRunView, StartDeepWaterBriefRequest>({
    invalidateOnSettled: [deepWaterKeys.run(runId), deepWaterKeys.lists],
    mutationFn: (api, input) => api.post(`${researchRunPath(runId)}/start`, input, undefined, DeepWaterResearchRunViewSchema),
    onError: onDeepWaterActionError,
    onSuccess: (run, _input, { queryClient }) => {
      if (!scope) return
      queryClient.setQueryData<DeepWaterBriefView>(
        deepWaterKeys.brief(runId, scope),
        (brief) => (brief ? briefWithRunView(brief, run) : brief),
      )
    },
  })
}

const ResearchCancelAnswerSchema = z.object({ id: z.string().uuid(), status: z.string().min(1) })
export type ResearchCancelAnswer = z.infer<typeof ResearchCancelAnswerSchema>

export const hasResearchStopped = (answer: Pick<ResearchCancelAnswer, 'status'>): boolean =>
  answer.status === 'cancelled' || answer.status === 'completed' || answer.status === 'failed' || answer.status === 'warning'

export const useCancelResearchRun = () =>
  useApiMutation<ResearchCancelAnswer, { actionId: string; runId: string }>({
    mutationFn: (api, input) =>
      api.post(`${researchRunPath(input.runId)}/cancel`, { actionId: input.actionId }, undefined, ResearchCancelAnswerSchema),
    onError: onDeepWaterActionError,
    onSettled: async (_result, _error, input, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: deepWaterKeys.lists })
      await queryClient.invalidateQueries({ queryKey: deepWaterKeys.run(input.runId) })
    },
  })

export const useRetryResearchDelivery = () =>
  useApiMutation<DeepWaterResearchRunView, { actionId: string; runId: string }>({
    invalidateOnSettled: (_result, _error, input) => [deepWaterKeys.run(input.runId)],
    mutationFn: (api, input) =>
      api.post(`${researchRunPath(input.runId)}/deliver`, { actionId: input.actionId }, undefined, DeepWaterResearchRunViewSchema),
    onError: onDeepWaterActionError,
  })

export const useSetDeepWaterTeamEnabled = () =>
  useApiMutation<IntegratedProductResponse, boolean>({
    invalidateOnSettled: [integratedProductsKeyPrefix, deepWaterAgentAccessKeyPrefix, appKeys.all],
    mutationFn: (api, enabled) =>
      api.patch<IntegratedProductResponse>('/api/v1/integrations/products/deep-water/team-enablement', { enabled }),
  })
