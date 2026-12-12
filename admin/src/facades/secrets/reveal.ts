import type {
  SecretReveal,
  SecretRevealChallenge,
  SecretRevealVerificationState,
  VerifySecretRevealBody,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'

/**
 * Showing a secret to the person who may manage it
 * (docs/secret-management-spec.md → "Showing a secret"). Nothing here is a
 * query: a value, a password or a code never enters the query cache, and each
 * mutation is collected the moment nothing observes it. A caller takes the
 * value out of `mutateAsync` and calls `reset()` at once, so the mutation does
 * not hold it either.
 */
const NOT_KEPT = { gcTime: 0, retry: false } as const

/** `POST /api/v1/workflows/secrets/:reference/reveal`: the value, once. */
export const useRevealSecret = () => {
  const apiClient = useApiClient()
  return useMutation({
    ...NOT_KEPT,
    mutationFn: (reference: string) => apiClient.post<SecretReveal>(`/api/v1/workflows/secrets/${reference}/reveal`, {}),
  })
}

/** Ask the sign-in service to send a code (installs bound to it). */
export const useStartSecretRevealChallenge = () => {
  const apiClient = useApiClient()
  return useMutation({
    ...NOT_KEPT,
    mutationFn: () => apiClient.post<SecretRevealChallenge>('/api/v1/workflows/secrets/reveal-verification/challenge', {}),
  })
}

/** The person's password, or the code they were sent; on success this session may show secrets for a few minutes. */
export const useVerifySecretReveal = () => {
  const apiClient = useApiClient()
  return useMutation({
    ...NOT_KEPT,
    mutationFn: (body: VerifySecretRevealBody) =>
      apiClient.post<SecretRevealVerificationState>('/api/v1/workflows/secrets/reveal-verification', body),
  })
}
