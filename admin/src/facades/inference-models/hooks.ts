import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'

/**
 * The one thing the instance operator does to a model directly: ask it to
 * answer. Every other decision about a model is made through a tier
 * (`./tiers.ts`).
 */

export type InferenceModelTestResult = {
  failure?: { code: string; message: string }
  latencyMs: number
  model: string
  ok: boolean
  provider: string
  reply?: string
}

/**
 * Send one real prompt to one exact pair.
 *
 * The call is billed — it is an ordinary inference call carrying the
 * operator's own attribution — and a provider refusal comes back as a *result*
 * with the provider's own words, never as a thrown error, so the page can tell
 * a bad key from a retired model from a timeout.
 */
export const useTestDeploymentModel = () => {
  const apiClient = useApiClient()

  return useMutation({
    mutationFn: (input: { model: string; provider: string }) =>
      apiClient.post<InferenceModelTestResult>('/api/v1/inference/models/test', input),
  })
}
