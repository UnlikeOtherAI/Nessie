import type { SecretRecord as SharedSecretRecord, SecretScopeType } from '@nessie/schemas'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { secretKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export type { SecretScopeType }
export type SecretRecord = SharedSecretRecord

export type SecretLoginFields = {
  userName?: string | null
  webAddress?: string | null
  note?: string | null
}

export type CreateSecretInput = {
  name: string
  value: string
  description?: string
  provider?: string
  scopeType: SecretScopeType
  scopeId?: string
  locked?: boolean
} & SecretLoginFields

export type UpdateSecretInput = SecretLoginFields & {
  reference: string
  name?: string
  description?: string | null
}

export const useSecrets = (enabled = true) => {
  const { me } = useAuthSession()
  return useApiQuery<SecretRecord[]>({
    enabled: enabled && Boolean(me),
    path: '/api/v1/workflows/secrets',
    queryKey: secretKeys.visible(me?.user.id, me?.context.organizationId, me?.context.teamId),
    gcTime: 0,
  })
}

export const useCreateSecret = () =>
  useApiMutation<SecretRecord, CreateSecretInput>({
    gcTime: 0,
    invalidate: [secretKeys.all],
    mutationFn: (api, input) => api.post('/api/v1/workflows/secrets', input),
  })

export const useRotateSecret = () =>
  useApiMutation<SecretRecord, { reference: string; value: string }>({
    gcTime: 0,
    invalidate: [secretKeys.all],
    mutationFn: (api, { reference, value }) => api.post(`/api/v1/workflows/secrets/${reference}/rotate`, { value }),
  })

export const useUpdateSecret = () =>
  useApiMutation<SecretRecord, UpdateSecretInput>({
    invalidate: [secretKeys.all],
    mutationFn: (api, { reference, ...changes }) => api.patch(`/api/v1/workflows/secrets/${reference}`, changes),
  })

export const useRevokeSecret = () =>
  useApiMutation<SecretRecord, string>({
    invalidate: [secretKeys.all],
    mutationFn: (api, reference) => api.post(`/api/v1/workflows/secrets/${reference}/revoke`, {}),
  })
