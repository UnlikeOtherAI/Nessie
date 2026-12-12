import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { SecretRecord as SharedSecretRecord, SecretScopeType } from '@nessie/schemas'

import { secretKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

export type { SecretScopeType }

// The server-enforced shape (`SecretRecordSchema`, parsed on every response
// in `api/src/routes/secrets.ts`) rather than a hand-copied type, so a field
// the server adds or renames cannot silently drift from what this client
// reads.
export type SecretRecord = SharedSecretRecord

export type CreateSecretInput = {
  name: string
  value: string
  description?: string
  provider?: string
  scopeType: SecretScopeType
  scopeId?: string
  locked?: boolean
} & SecretLoginFields

/** A login's details (docs/secret-management-spec.md → "Login details"); `null` clears one. */
export type SecretLoginFields = {
  userName?: string | null
  webAddress?: string | null
  note?: string | null
}

/** `PATCH /api/v1/workflows/secrets/:reference`: what changes, never the value. */
export type UpdateSecretInput = SecretLoginFields & {
  reference: string
  name?: string
  description?: string | null
}

/** `enabled` lets a summary skip the read for a viewer it shows no keys to. */
export const useSecrets = (enabled = true) => {
  const apiClient = useApiClient()
  return useQuery<SecretRecord[]>({
    enabled,
    queryKey: secretKeys.all,
    queryFn: () => apiClient.get('/api/v1/workflows/secrets'),
  })
}

// A mutation keeps its variables in the client's cache until it is collected.
// A secret's value is one of them, so these two are collected the moment
// nothing observes them, and never outlive the form that typed the value.
const VALUE_CARRYING = { gcTime: 0 } as const

export const useCreateSecret = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    ...VALUE_CARRYING,
    mutationFn: (input: CreateSecretInput) => apiClient.post<SecretRecord>('/api/v1/workflows/secrets', input),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: secretKeys.all }),
  })
}

/** Replace a secret's value (`POST /api/v1/workflows/secrets/:reference/rotate`); its metadata stays. */
export const useRotateSecret = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    ...VALUE_CARRYING,
    mutationFn: ({ reference, value }: { reference: string; value: string }) =>
      apiClient.post<SecretRecord>(`/api/v1/workflows/secrets/${reference}/rotate`, { value }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: secretKeys.all }),
  })
}

/** Change a secret's name, description or login details; its value stays (`useRotateSecret` changes that). */
export const useUpdateSecret = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ reference, ...changes }: UpdateSecretInput) =>
      apiClient.patch<SecretRecord>(`/api/v1/workflows/secrets/${reference}`, changes),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: secretKeys.all }),
  })
}

export const useRevokeSecret = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (reference: string) => apiClient.post<SecretRecord>(`/api/v1/workflows/secrets/${reference}/revoke`, {}),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: secretKeys.all }),
  })
}
