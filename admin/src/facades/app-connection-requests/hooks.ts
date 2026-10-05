import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  BeginAppConnectionRequestResponse,
  AppSetupCardPresenter,
} from '@nessie/schemas'

import { appConnectionRequestKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

/** The request id is opaque; the server resolves all live, viewer-scoped state. */
export const useAppConnectionRequestCard = (requestId: string | undefined) => {
  const apiClient = useApiClient()

  return useQuery<AppSetupCardPresenter>({
    queryKey: appConnectionRequestKeys.card(requestId),
    queryFn: () => apiClient.get(`/api/agent-app-connection-requests/${requestId}`),
    enabled: Boolean(requestId),
    // Each pointer resolves a private consent decision. Another request's card
    // must never provide its app choice or actions while this one is loading.
    placeholderData: undefined,
    // The OAuth callback can return through another browser or a native system
    // session, where there is no shared popup event. The request remains the
    // source of truth; this is only a bounded re-read while it is connecting.
    refetchInterval: (query) => query.state.data?.status === 'connecting' ? 2_000 : false,
  })
}

/** Starts the one card-selected app; the immediate OAuth URL is never cached. */
export const useBeginAppConnectionRequest = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { catalogEntryId: string; requestId: string }) =>
      apiClient.post<BeginAppConnectionRequestResponse>(
        `/api/agent-app-connection-requests/${input.requestId}/begin`,
        { catalogEntryId: input.catalogEntryId },
      ),
    onSuccess: (_result, input) => {
      void queryClient.invalidateQueries({ queryKey: appConnectionRequestKeys.card(input.requestId) })
    },
  })
}

/** The two explicit recovery presses reuse the same viewer-scoped request doorway. */
export const useAppConnectionRecoveryAction = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    gcTime: 0,
    mutationFn: (input: { requestId: string; action: 'resume' | 'secret'; secret?: string }) =>
      apiClient.post(`/api/agent-app-connection-requests/${input.requestId}/${input.action}`,
        input.action === 'secret' ? { secret: input.secret } : {}),
    onSettled: (_result, _error, input) => {
      void queryClient.invalidateQueries({ queryKey: appConnectionRequestKeys.card(input.requestId) })
    },
  })
}

/**
 * A person's own API client for an app that needs one. The secret travels
 * from the masked form to the sealed store in this one request; `gcTime: 0`
 * and the caller's `reset()` keep it out of the mutation cache afterwards.
 * Saving the client starts the sign-in, so the answer is Begin's.
 */
export const useSubmitAppConnectionClient = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    gcTime: 0,
    mutationFn: (input: { clientId: string; clientSecret: string; requestId: string }) =>
      apiClient.post<BeginAppConnectionRequestResponse>(
        `/api/agent-app-connection-requests/${input.requestId}/client`,
        { clientId: input.clientId, clientSecret: input.clientSecret },
      ),
    // The card says what went wrong beside the form.
    onError: () => undefined,
    onSettled: (_result, _error, input) => {
      void queryClient.invalidateQueries({ queryKey: appConnectionRequestKeys.card(input.requestId) })
    },
  })
}

/** Which of the authorised organisations the connection works in. */
export const useChooseAppConnectionResource = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { requestId: string; resourceId: string }) =>
      apiClient.post(`/api/agent-app-connection-requests/${input.requestId}/resource`, {
        resourceId: input.resourceId,
      }),
    onError: () => undefined,
    onSettled: (_result, _error, input) => {
      void queryClient.invalidateQueries({ queryKey: appConnectionRequestKeys.card(input.requestId) })
    },
  })
}
