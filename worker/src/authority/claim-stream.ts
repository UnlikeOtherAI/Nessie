import { withoutTeamAuthority } from '@nessie/runtime'

import { captureWorkerClaimGuard, captureWorkerExternalOperation } from './claim-context.js'

/** Each caller-facing next() retains the original claim, including after its first yield. */
export const bindIteratorToWorkerClaim = <T>(
  open: () => Promise<AsyncIterator<T>>,
  onClose?: () => void,
): AsyncIterableIterator<T> => {
  const assertOriginal = captureWorkerClaimGuard()
  const operation = captureWorkerExternalOperation()
  let iterator: AsyncIterator<T> | undefined
  let closed = false
  const cancel = async (): Promise<void> => {
    if (closed) return
    closed = true
    // Only this previously opened iterator is cancelled. Cleanup has no
    // product authority and its result can never become private output.
    await withoutTeamAuthority(async () => {
      try { await iterator?.return?.() } finally { onClose?.() }
    })
  }
  const guarded: AsyncIterableIterator<T> = {
    next: async () => {
      assertOriginal()
      if (closed) return { done: true, value: undefined }
      try {
        const next = await operation(async () => {
          iterator ??= await open()
          return iterator.next()
        })
        if (next.done) await cancel()
        return next
      } catch (error) {
        // Preserve an authority refusal even if cancellation also fails.
        await cancel().catch(() => undefined)
        throw error
      }
    },
    return: async () => { assertOriginal(); await cancel(); return { done: true, value: undefined } },
    throw: async (error: unknown) => { assertOriginal(); await cancel(); throw error },
    [Symbol.asyncIterator]: () => { assertOriginal(); return guarded },
  }
  return guarded
}
