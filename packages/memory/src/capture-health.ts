import { isExpectedNoiseError, safeStatusCode } from '@nessie/error-reporting'
import { captureNodeFault } from '@nessie/error-reporting/node'
import type { ModelClient } from '@nessie/runtime'

type CaptureOperation = 'embedding' | 'metadata' | 'reasoning'
const captureFailures = new WeakMap<ModelClient, Partial<Record<CaptureOperation, number>>>()

const captureStatus = (error: unknown): number | undefined => {
  if (!error || typeof error !== 'object') return undefined
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown }
  return safeStatusCode(statusCode) ?? safeStatusCode(status)
}

export const captureHealth = (client: ModelClient, operation: CaptureOperation) => {
  const failures = captureFailures.get(client) ?? {}
  captureFailures.set(client, failures)
  let degraded = false
  return {
    failed: (error: unknown): void => {
      degraded = true
      if (isExpectedNoiseError(error, { statusCode: captureStatus(error) })) return
      const count = (failures[operation] ?? 0) + 1
      failures[operation] = count
      if (count >= 3) {
        captureNodeFault(new Error('Memory model operation repeatedly failed'), {
          component: 'memory', phase: 'capture', faultCode: `${operation}_degraded`,
        })
      }
    },
    settled: (): void => {
      if (!degraded) delete failures[operation]
    },
  }
}
