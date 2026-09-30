import { getDispatchControl, TeamScopeError } from '@nessie/db'
import { z } from 'zod'
import type { Pool } from 'pg'

import { withTeamAuthority, withoutTeamAuthority } from './team-authority-context.js'
import { assertTeamAdmission, type TeamAdmission } from './team-admission.js'
import { WorkerTeamClaimProofSchema, type WorkerTeamClaimProof } from './worker-team-authority.js'
import type { FreshClaimAuthority, WorkerDispatchRuntime } from './worker-dispatch-contract.js'
import type { QueueJob, QueueJobClaim } from './queue-contract.js'
import { bootAdmitter, type PrivateBoot } from './worker-boot-authority.js'
import { createControlTickOperations, type TickClaim } from './worker-control-purpose.js'

const hex = z.string().regex(/^[0-9a-f]{64}$/)
export const ClaimedJobSchema = z.object({ id: z.string().uuid(), topic: z.string().min(1).max(200),
  organizationId: z.string().uuid(), teamId: z.string().uuid(), attempt: z.number().int().positive(),
  receiptId: z.string().uuid(), fence: hex, nonce: hex,
  workerBootId: z.string().uuid(), leaseUntil: z.string().datetime(),
}).strict()
export const JobContentSchema = z.object({ payload: z.unknown(), enqueuedAt: z.string().datetime(),
  maxAttempts: z.number().int().positive() }).strict()

export type ClaimLifetime = FreshClaimAuthority & {
  proof: WorkerTeamClaimProof
  retire(): void
}
export const createClaimLifetime = (
  proof: WorkerTeamClaimProof, authorize: (opaque: unknown) => Promise<TeamAdmission>, boot: PrivateBoot,
  onRetire: () => void = () => undefined,
): ClaimLifetime => {
  const pinned = Object.freeze(WorkerTeamClaimProofSchema.parse(proof))
  let active = true
  return Object.freeze({ proof: pinned, retire: () => { active = false; onRetire() },
    runWithFreshClaimAuthority: async <T>(body: () => Promise<T>): Promise<T> => {
      if (!active || boot.retired) throw new TeamScopeError('The original claim has retired.')
      const admission = await withoutTeamAuthority(() => authorize(pinned))
      assertTeamAdmission(admission)
      if (!active || boot.retired) throw new TeamScopeError('The original claim has retired.')
      const result = await withoutTeamAuthority(() => withTeamAuthority(admission, body))
      if (!active || boot.retired) throw new TeamScopeError('The original claim has retired.')
      return result
    } })
}

export type DispatchQueueOperations = Readonly<{
  claim(topic: string, ttlSeconds: number, scopedPool: Pool):
    Promise<{ job: QueueJob; authority: FreshClaimAuthority } | null>
  renew(claim: QueueJobClaim, ttlSeconds: number): Promise<boolean>
  settle(claim: QueueJobClaim, outcome: 'done' | 'retry' | 'abandoned' | 'authority_revoked', delayMs?: number): Promise<boolean>
  claimTick(kind: string): Promise<TickClaim | null>
  validateTick(claim: TickClaim): Promise<boolean>
  renewTick(claim: TickClaim): Promise<boolean>
  settleTick(claim: TickClaim): Promise<boolean>
  runTick<T>(claim: TickClaim, body: () => Promise<T>, signal?: AbortSignal): Promise<T>
}>
const queueHandles = new WeakMap<WorkerDispatchRuntime, DispatchQueueOperations>()
const controlBindings = new WeakMap<DispatchQueueOperations, (runtime: WorkerDispatchRuntime) => void>()
export const installDispatchQueue = (runtime: WorkerDispatchRuntime, operations: DispatchQueueOperations): void => {
  if (queueHandles.has(runtime)) throw new TeamScopeError('The dispatch runtime is already installed.')
  const bind = controlBindings.get(operations)
  if (!bind) throw new TeamScopeError('The original control boot is required.')
  bind(runtime)
  queueHandles.set(runtime, Object.freeze(operations))
}
export const dispatchQueue = (runtime: WorkerDispatchRuntime): DispatchQueueOperations => {
  const operations = queueHandles.get(runtime)
  if (!operations) throw new TeamScopeError('A verified worker dispatch runtime is required.')
  return operations
}

export const createDispatchQueueOperations = (
  boot: PrivateBoot, authorize: (opaque: unknown) => Promise<TeamAdmission>,
  track: (lifetime: ClaimLifetime) => () => void,
): DispatchQueueOperations => {
  const broker = getDispatchControl()
  const admit = bootAdmitter(boot)
  const claims = new WeakMap<QueueJobClaim, ClaimLifetime>()
  const bootInput = () => ({ workerBootId: boot.id, workerBootToken: boot.token })
  const cap = () => admit.admit(null)
  const ticks = createControlTickOperations(boot)
  const operations: DispatchQueueOperations = {
    claim: async (topic, ttlSeconds, scopedPool) => {
      if (boot.retired) return null
      const value = await broker.claimNextJob(await cap(), { ...bootInput(), topic, ttlSeconds })
      if (value === null) return null
      const row = ClaimedJobSchema.parse(value)
      let forget = (): void => undefined
      const lifetime = createClaimLifetime({ kind: 'job', receiptId: row.receiptId, fence: row.fence,
        nonce: row.nonce, workerBootId: boot.id, workerBootToken: boot.token }, authorize, boot, () => forget())
      forget = track(lifetime)
      try {
        const content = await lifetime.runWithFreshClaimAuthority(async () => {
          const result = await scopedPool.query(
            `SELECT payload,enqueued_at,max_attempts FROM queue_jobs WHERE id=$1 AND attempt=$2
             AND claim_receipt_id=$3 AND claim_fence=$4 AND status='processing' AND locked_until>now()`,
            [row.id, row.attempt, row.receiptId, row.fence],
          )
          const item = result.rows[0]
          return JobContentSchema.parse(item ? { payload: item.payload,
            enqueuedAt: item.enqueued_at.toISOString(), maxAttempts: item.max_attempts } : null)
        })
        const job = Object.freeze({ ...row, ...content, payload: content.payload })
        claims.set(job, lifetime)
        return { job, authority: Object.freeze({ runWithFreshClaimAuthority: lifetime.runWithFreshClaimAuthority }) }
      } catch (error) {
        await broker.settleClaim(await cap(), { ...lifetime.proof, outcome: 'authority_revoked', delayMs: 0 })
          .catch(() => undefined)
        lifetime.retire()
        throw error
      }
    },
    renew: async (claim, ttlSeconds) => {
      const lifetime = claims.get(claim)
      if (!lifetime || boot.retired) return false
      try {
        const fresh = await withoutTeamAuthority(() => authorize(lifetime.proof))
        return await broker.renewClaim(fresh.control, { ...lifetime.proof, ttlSeconds }) === true
      } catch { lifetime.retire(); return false }
    },
    settle: async (claim, outcome, delayMs = 0) => {
      const lifetime = claims.get(claim)
      if (!lifetime) return false
      try {
        if (outcome === 'done') await withoutTeamAuthority(() => authorize(lifetime.proof))
        return await broker.settleClaim(await cap(), { ...lifetime.proof, outcome, delayMs }) === true
      }
      finally { lifetime.retire(); claims.delete(claim) }
    },
    claimTick: ticks.claimTick,
    validateTick: ticks.validateTick,
    renewTick: ticks.renewTick,
    settleTick: ticks.settleTick,
    runTick: ticks.runTick,
  }
  controlBindings.set(operations, ticks.bindRuntime)
  return operations
}
