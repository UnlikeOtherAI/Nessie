import { AsyncLocalStorage } from 'node:async_hooks'
import { redactDetectedSecrets } from '@nessie/schemas'
import type { AgenticToolResult } from './tool-types.js'

const originals = new AsyncLocalStorage<{ values: Set<string>; bytes: number }>()
const MAX_ORIGINAL_BYTES = 32_000_000
export class ToolOriginalEvidenceError extends Error {
  override readonly name = 'ToolOriginalEvidenceError'
  readonly fatalToolExecution = true
}

export const redactToolOriginalOutput = (value: string): string => {
  if (Buffer.byteLength(value, 'utf8') > MAX_ORIGINAL_BYTES) {
    throw new ToolOriginalEvidenceError('Tool original evidence exceeds its durable allowance')
  }
  try { return redactDetectedSecrets(value) }
  catch { throw new ToolOriginalEvidenceError('Tool original evidence could not be safely redacted') }
}

/** Called at existing presentation cuts; captures only available authorized text, never credentials or binary blobs. */
export const retainToolOriginalOutput = (value: string): void => {
  const scope = originals.getStore()
  if (!scope) return
  const text = redactToolOriginalOutput(value)
  if (scope.values.has(text)) return
  const bytes = Buffer.byteLength(text, 'utf8')
  if (scope.bytes + bytes > MAX_ORIGINAL_BYTES) throw new ToolOriginalEvidenceError('Tool original evidence exceeds its durable allowance')
  scope.values.add(text)
  scope.bytes += bytes
}

/** Inner builtin/executor scopes preserve each worker's own originals through its existing evidence writer. */
export const collectToolOriginalOutputs = <T extends AgenticToolResult>(
  work: () => Promise<T>,
): Promise<T & { originalOutputs?: string[] }> =>
  originals.run({ values: new Set(), bytes: 0 }, async () => {
    const result = await work()
    const values = [...new Set([...(result.originalOutputs ?? []), ...originals.getStore()!.values]
      .map(redactToolOriginalOutput))]
    if (values.reduce((bytes, value) => bytes + Buffer.byteLength(value, 'utf8'), 0) > MAX_ORIGINAL_BYTES) {
      throw new ToolOriginalEvidenceError('Combined tool original evidence exceeds its durable allowance')
    }
    return values.length ? { ...result, originalOutputs: values } : result
  })
