import { AsyncLocalStorage } from 'node:async_hooks'

import { TeamScopeError, type AdmittedAuthControl } from '@nessie/db'

import { assertGenuineControlRuntime } from './worker-control-purpose.js'
import { freshTeamAuthority } from './team-authority-context.js'
import type { WorkerDispatchRuntime } from './worker-dispatch-contract.js'
import type { ClaimLifetime } from './worker-dispatch-state.js'
import type { WorkerTeamClaimProof } from './worker-team-authority.js'

type OriginalSweep = Readonly<{ runtime: WorkerDispatchRuntime; kind: string; lifetime: ClaimLifetime }>
const originals = new AsyncLocalStorage<OriginalSweep>()

/** Package-internal installation, only around the genuinely claimed target's continuation. */
export const withOriginalSweep = <T>(
  runtime: WorkerDispatchRuntime, kind: string, lifetime: ClaimLifetime, body: () => Promise<T>,
): Promise<T> => {
  assertGenuineControlRuntime(runtime)
  if (lifetime.proof.kind !== 'sweep' || originals.getStore()) throw new TeamScopeError()
  return originals.run(Object.freeze({ runtime, kind, lifetime }), body)
}

/** Private consumers receive only this frame's original proof and freshly reverified admission. */
export const consumeOriginalSweep = async <T>(
  runtime: WorkerDispatchRuntime, expectedKind: string,
  action: (cap: AdmittedAuthControl, proof: WorkerTeamClaimProof) => Promise<T>,
): Promise<T> => {
  assertGenuineControlRuntime(runtime)
  const frame = originals.getStore()
  if (!frame || frame.runtime !== runtime || frame.kind !== expectedKind) {
    throw new TeamScopeError('The original fixed sweep is required.')
  }
  return frame.lifetime.runWithFreshClaimAuthority(async () => {
    const original = await freshTeamAuthority()
    if (original.control.kind !== 'sweep_receipt' || original.control.authorityRef !== frame.lifetime.proof.receiptId
      || original.control.authorityFence !== frame.lifetime.proof.fence) throw new TeamScopeError()
    // The fixed SQL effect may legitimately retire its target. Its closed DTO
    // is returned within this claim lifetime; no post-effect content read follows.
    return action(original.control, frame.lifetime.proof)
  })
}
