import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  PushApnsEnvironment,
  PushCredentialResult,
  PushProvider,
  PushStatusResponse,
  PushTestResult,
  UiLanguage,
} from '@nessie/schemas'
import { putMultipart } from '../../lib/multipart'
import { platformPushKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'

export const usePushStatus = (enabled = true) => {
  const apiClient = useApiClient()

  return useQuery<PushStatusResponse>({
    enabled,
    queryKey: platformPushKeys.status,
    queryFn: () => apiClient.get('/api/v1/billing-platform/platform/push/status'),
  })
}

export type UploadApnsInput = {
  file: File
  keyId?: string
  teamId: string
  topic: string
  environment?: PushApnsEnvironment
}

export const useUploadApns = () => {
  const { token } = useAuthSession()
  const queryClient = useQueryClient()

  return useMutation<PushCredentialResult, Error, UploadApnsInput>({
    mutationFn: ({ file, keyId, teamId, topic, environment }) => {
      const fields: Record<string, string> = { teamId, topic }
      if (keyId) fields.keyId = keyId
      if (environment) fields.environment = environment
      return putMultipart('/api/v1/billing-platform/platform/push/apns', file, fields, token)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: platformPushKeys.status })
    },
  })
}

export const useUploadFcm = () => {
  const { token } = useAuthSession()
  const queryClient = useQueryClient()

  return useMutation<PushCredentialResult, Error, { file: File }>({
    mutationFn: ({ file }) =>
      putMultipart('/api/v1/billing-platform/platform/push/fcm', file, {}, token),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: platformPushKeys.status })
    },
  })
}

export const useTestPush = () => {
  const apiClient = useApiClient()

  return useMutation<PushTestResult, Error, { provider: PushProvider; locale: UiLanguage; deviceToken?: string }>({
    mutationFn: (input) => apiClient.post('/api/v1/billing-platform/platform/push/test', input),
  })
}

export const useDeletePushCredential = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation<PushCredentialResult, Error, PushProvider>({
    mutationFn: (provider) => apiClient.delete(`/api/v1/billing-platform/platform/push/${provider}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: platformPushKeys.status })
    },
  })
}
