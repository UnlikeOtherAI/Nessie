import type {
  PushApnsEnvironment,
  PushCredentialResult,
  PushProvider,
  PushStatusResponse,
  PushTestResult,
  UiLanguage,
} from '@nessie/schemas'
import { putMultipart } from '../../lib/uploads'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { platformPushKeys } from './keys'

export const usePushStatus = (enabled = true) =>
  useApiQuery<PushStatusResponse>({
    enabled,
    path: '/api/v1/billing-platform/platform/push/status',
    queryKey: platformPushKeys.status,
  })

export type UploadApnsInput = {
  file: File
  keyId?: string
  teamId: string
  topic: string
  environment?: PushApnsEnvironment
}

export const useUploadApns = () => {
  const { token } = useAuthSession()
  return useApiMutation<PushCredentialResult, UploadApnsInput>({
    invalidate: [platformPushKeys.status],
    mutationFn: (_api, { file, keyId, teamId, topic, environment }) =>
      putMultipart(
        '/api/v1/billing-platform/platform/push/apns',
        file,
        { teamId, topic, ...(keyId ? { keyId } : {}), ...(environment ? { environment } : {}) },
        token,
      ),
  })
}

export const useUploadFcm = () => {
  const { token } = useAuthSession()
  return useApiMutation<PushCredentialResult, { file: File }>({
    invalidate: [platformPushKeys.status],
    mutationFn: (_api, { file }) => putMultipart('/api/v1/billing-platform/platform/push/fcm', file, {}, token),
  })
}

export const useTestPush = () =>
  useApiMutation<PushTestResult, { provider: PushProvider; locale: UiLanguage; deviceToken?: string }>({
    mutationFn: (apiClient, input) => apiClient.post('/api/v1/billing-platform/platform/push/test', input),
  })

export const useDeletePushCredential = () =>
  useApiMutation<PushCredentialResult, PushProvider>({
    invalidate: [platformPushKeys.status],
    mutationFn: (apiClient, provider) => apiClient.delete(`/api/v1/billing-platform/platform/push/${provider}`),
  })
