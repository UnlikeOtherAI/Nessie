import type { InvocationRecord } from '@nessie/runtime'
import { redactDetectedSecrets } from '@nessie/schemas'

/** Preserve the original classification while scrubbing both surfaced and durable diagnostics. */
export const redactInferenceFailure = (error: Error, utilityPurpose?: string): InvocationRecord | undefined => {
  Object.defineProperty(error, 'message', {
    configurable: true, value: redactDetectedSecrets(error.message).slice(0, 2_000), writable: true,
  })
  const failure = error as Error & { invocation?: InvocationRecord }
  if (!failure.invocation) return undefined
  const invocation = { ...failure.invocation, metadata: { ...failure.invocation.metadata,
    ...(typeof failure.invocation.metadata?.errorMessage === 'string'
      ? { errorMessage: redactDetectedSecrets(failure.invocation.metadata.errorMessage).slice(0, 2_000) } : {}),
    ...(utilityPurpose ? { utilityPurpose } : {}),
  } }
  failure.invocation = invocation
  return invocation
}
