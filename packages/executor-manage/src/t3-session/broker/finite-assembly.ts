import { createHash } from 'node:crypto'
import { T3_FINITE_FRAGMENT_LIMITS, type T3FiniteFragment } from '@nessie/schemas/t3-session'
import { validateT3FiniteFragment, requireT3SameFiniteTransfer, type T3FiniteTransfer } from './fragment-store.js'
import { requireT3 } from './validation.js'

let heldBytes = 0

/** Partial bytes are process-local, bounded and never released as a user result.
 * The caller disposes on every cancellation, source change, expiry and failure.
 */
export function createT3FiniteAssembly() {
  let bytes: Buffer | undefined
  let transfer: T3FiniteTransfer | undefined
  const dispose = () => {
    if (bytes) heldBytes -= bytes.length
    bytes = undefined
    transfer = undefined
  }
  return {
    dispose,
    get active() { return transfer !== undefined },
    accept(raw: T3FiniteFragment, ordinal: number, final: boolean): Buffer | null {
      try {
        const parsed = validateT3FiniteFragment(raw, ordinal, final)
        const fragment = parsed.fragment
        if (!transfer) {
          requireT3(fragment.index === 0, 'T3_FRAGMENT_ORDINAL')
          requireT3(heldBytes + fragment.totalBytes <= T3_FINITE_FRAGMENT_LIMITS.bufferedBytes, 'T3_FRAGMENT_CAPACITY')
          bytes = Buffer.allocUnsafe(fragment.totalBytes)
          heldBytes += bytes.length
          transfer = { version: 1, digest: fragment.digest, totalBytes: fragment.totalBytes,
            count: fragment.count, nextIndex: 0 }
        }
        requireT3SameFiniteTransfer(transfer, fragment)
        requireT3(transfer.nextIndex === fragment.index && bytes, 'T3_FRAGMENT_ORDINAL')
        parsed.bytes.copy(bytes, fragment.index * T3_FINITE_FRAGMENT_LIMITS.bytes)
        transfer.nextIndex++
        if (!final) return null
        requireT3(transfer.nextIndex === transfer.count
          && 'sha256:' + createHash('sha256').update(bytes).digest('hex') === transfer.digest, 'T3_FRAGMENT_DIGEST')
        return bytes
      } catch (error) { dispose(); throw error }
    },
  }
}
