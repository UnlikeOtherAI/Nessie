import type {
  AppSetupCardPresenter,
  BeginAppConnectionRequestResponse,
  ConnectionFieldInput,
} from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { appConnectionRequestKeys } from './keys'

export const useAppConnectionRequestCard = (requestId: string | undefined) =>
  useApiQuery<AppSetupCardPresenter>({
    enabled: Boolean(requestId),
    path: `/api/v1/integrations/agent-app-connection-requests/${requestId}`,
    placeholderData: undefined,
    queryKey: appConnectionRequestKeys.card(requestId),
  })

export const useBeginAppConnectionRequest = () =>
  useApiMutation<
    BeginAppConnectionRequestResponse,
    { catalogEntryId: string; requestId: string; connectionFields?: ConnectionFieldInput }
  >({
    invalidate: (_result, input) => [appConnectionRequestKeys.card(input.requestId)],
    mutationFn: (apiClient, input) =>
      apiClient.post<BeginAppConnectionRequestResponse>(
        `/api/v1/integrations/agent-app-connection-requests/${input.requestId}/begin`,
        {
          catalogEntryId: input.catalogEntryId,
          ...(input.connectionFields ? { connectionFields: input.connectionFields } : {}),
        },
      ),
  })

export const useAppConnectionRecoveryAction = () =>
  useApiMutation<
    unknown,
    { requestId: string; action: 'resume' | 'secret'; secret?: string; connectionFields?: ConnectionFieldInput }
  >({
    gcTime: 0,
    invalidateOnSettled: (_result, _error, input) => [appConnectionRequestKeys.card(input.requestId)],
    mutationFn: (apiClient, input) =>
      apiClient.post(
        `/api/v1/integrations/agent-app-connection-requests/${input.requestId}/${input.action}`,
        input.action === 'secret'
          ? { secret: input.secret, ...(input.connectionFields ? { connectionFields: input.connectionFields } : {}) }
          : {},
      ),
  })

export const useSubmitAppConnectionClient = () =>
  useApiMutation<
    BeginAppConnectionRequestResponse,
    { clientId: string; clientSecret: string; requestId: string; connectionFields?: ConnectionFieldInput }
  >({
    gcTime: 0,
    invalidateOnSettled: (_result, _error, input) => [appConnectionRequestKeys.card(input.requestId)],
    mutationFn: (apiClient, input) =>
      apiClient.post<BeginAppConnectionRequestResponse>(
        `/api/v1/integrations/agent-app-connection-requests/${input.requestId}/client`,
        {
          clientId: input.clientId,
          clientSecret: input.clientSecret,
          ...(input.connectionFields ? { connectionFields: input.connectionFields } : {}),
        },
      ),
    onError: () => undefined,
  })

export const useChooseAppConnectionResource = () =>
  useApiMutation<unknown, { requestId: string; resourceId: string }>({
    invalidateOnSettled: (_result, _error, input) => [appConnectionRequestKeys.card(input.requestId)],
    mutationFn: (apiClient, input) =>
      apiClient.post(`/api/v1/integrations/agent-app-connection-requests/${input.requestId}/resource`, { resourceId: input.resourceId }),
    onError: () => undefined,
  })
