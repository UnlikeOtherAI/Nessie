import { DeepTestApiError, type DeepTestClient, type DeepTestClientCallContext, type DeepTestInferenceOption } from '@nessie/runtime'
import type { DeepTestInferenceIdSchema } from '@nessie/schemas'
import type { z } from 'zod'

import {
  DeepTestServiceError,
  optionalDeepTestClient,
  resolveDeepTestContext,
  type DeepTestServiceDeps,
} from './deeptest-access.js'
import type { AuthorizedActionContext } from '@nessie/schemas'

export type DeepTestInferenceId = z.infer<typeof DeepTestInferenceIdSchema>

/** A DeepTest that does not name its options runs every review on the one it was set up with. */
const loadOptions = async (
  client: DeepTestClient,
  call: DeepTestClientCallContext,
): Promise<DeepTestInferenceOption[]> => {
  if (!client.listInferenceOptions) return []
  try {
    return await client.listInferenceOptions(call)
  } catch (error) {
    if (error instanceof DeepTestApiError && error.statusCode === 404) return []
    throw error
  }
}

const isAvailable = (options: readonly DeepTestInferenceOption[], id: DeepTestInferenceId): boolean =>
  options.find((option) => option.id === id)?.available ?? (id === 'external' && options.length === 0)

/** What to call the choice when asking DeepTest for a review; nothing when it offers no choice. */
export const inferenceOptionFor = async (
  client: DeepTestClient,
  call: DeepTestClientCallContext,
  id: DeepTestInferenceId,
): Promise<string | undefined> => {
  const options = await loadOptions(client, call)
  if (!isAvailable(options, id)) {
    throw new DeepTestServiceError(409, 'DEEPTEST_INFERENCE_UNAVAILABLE', id === 'nessie'
      ? 'Nessie inference is not available for reviews yet. Choose external inference.'
      : 'External inference is not available for reviews right now.')
  }
  return options.length > 0 ? id : undefined
}

/** Where a review's model calls may run, for the start dialog. Both are always listed. */
export const listReviewInference = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const client = optionalDeepTestClient(deps)
  const options = client ? await loadOptions(client, ctx.deepTestCall) : null
  return {
    options: (['external', 'nessie'] as const).map((id) => ({
      id, available: options !== null && isAvailable(options, id),
    })),
  }
}
