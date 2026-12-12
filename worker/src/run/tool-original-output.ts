import { AsyncLocalStorage } from 'node:async_hooks'
import { redactDetectedSecrets } from '@nessie/schemas'
import type { AgenticToolResult } from './tool-types.js'

const originals = new AsyncLocalStorage<{ values: string[] }>()
/**
 * What one call keeps of its complete originals. Past it the oldest are
 * dropped and the call carries on; the shortened result the model already has
 * is what remains of them. It never refuses or fails a call.
 */
const MAX_ORIGINAL_BYTES = 32_000_000
export class ToolOriginalEvidenceError extends Error {
  override readonly name = 'ToolOriginalEvidenceError'
  readonly fatalToolExecution = true
}

export const redactToolOriginalOutput = (value: string): string => {
  try { return redactDetectedSecrets(value) }
  catch { throw new ToolOriginalEvidenceError('Tool original evidence could not be safely redacted') }
}

const bytesOf = (value: string): number => Buffer.byteLength(value, 'utf8')

/** The newest originals that fit the allowance together, in their original order. */
const newestThatFit = (values: readonly string[]): string[] => {
  const kept: string[] = []
  let bytes = 0
  for (const value of [...values].reverse()) {
    const size = bytesOf(value)
    if (bytes + size > MAX_ORIGINAL_BYTES) continue
    kept.unshift(value)
    bytes += size
  }
  return kept
}

/** Called at existing presentation cuts; captures only available authorized text, never credentials or binary blobs. */
export const retainToolOriginalOutput = (value: string): void => {
  const scope = originals.getStore()
  // One original larger than the whole allowance is never kept, so it is never redacted for keeping either.
  if (!scope || bytesOf(value) > MAX_ORIGINAL_BYTES) return
  const text = redactToolOriginalOutput(value)
  if (scope.values.includes(text)) return
  scope.values = newestThatFit([...scope.values, text])
}

/** Inner builtin/executor scopes preserve each worker's own originals through its existing evidence writer. */
export const collectToolOriginalOutputs = <T extends AgenticToolResult>(
  work: () => Promise<T>,
): Promise<T & { originalOutputs?: string[] }> =>
  originals.run({ values: [] }, async () => {
    const result = await work()
    const values = newestThatFit([...new Set([...(result.originalOutputs ?? []), ...originals.getStore()!.values]
      .filter((value) => bytesOf(value) <= MAX_ORIGINAL_BYTES).map(redactToolOriginalOutput))])
    if (values.length) return { ...result, originalOutputs: values }
    const presented = { ...result }
    delete presented.originalOutputs
    return presented
  })
