import type { Pool } from 'pg'

import { TeamScopeError } from '@nessie/db'

import {
  LOCK_EXPIRED_AT_MAX_ATTEMPTS_REASON, type ControlTickHandler, type QueueHandler,
  type QueueJobClaim, type QueueProvider, type QueueSubscription,
} from './queue-contract.js'
import { createQueueSubscription } from './queue-subscription.js'
import { dispatchQueue } from './worker-dispatch-state.js'
import { CONTROL_QUEUE_TOPICS, isControlQueueTopic, type WorkerDispatchRuntime } from './worker-dispatch-contract.js'
import { withoutTeamAuthority } from './team-authority-context.js'

export * from './queue-contract.js'

/** The mechanical target grant can retire only this expired processing attempt. */
export const expireDeadQueueJobs = async (scopedPool: Pool, targetId: string): Promise<number> => {
  const result = await scopedPool.query(
    `UPDATE queue_jobs SET status='dead',error_message=$2,locked_until=NULL
     WHERE id=$1 AND status='processing' AND locked_until<now() AND attempt>=max_attempts`,
    [targetId, LOCK_EXPIRED_AT_MAX_ATTEMPTS_REASON],
  )
  return result.rowCount ?? 0
}

/** Content rows use the scoped pool; global dispatch exposes only fixed receipt operations. */
export class PgQueueProvider implements QueueProvider {
  private readonly dispatch: ReturnType<typeof dispatchQueue>
  private readonly ttlSeconds: number

  constructor(private readonly scopedPool: Pool, options: {
    dispatchRuntime: WorkerDispatchRuntime
    lockTtlSeconds?: number
  }) {
    this.dispatch = dispatchQueue(options.dispatchRuntime)
    this.ttlSeconds = options.lockTtlSeconds ?? 300
    if (!Number.isSafeInteger(this.ttlSeconds) || this.ttlSeconds < 3 || this.ttlSeconds > 600) {
      throw new TeamScopeError('The queue lease must be between three and six hundred seconds.')
    }
  }

  acknowledge(claim: QueueJobClaim): Promise<boolean> { return this.dispatch.settle(claim, 'done') }

  nack(claim: QueueJobClaim, reason?: string, options: { retryAfterMs?: number } = {}): Promise<boolean> {
    const delayMs = Math.max(0, Math.trunc(options.retryAfterMs ?? 0))
    if (!Number.isSafeInteger(delayMs) || delayMs > 86_400_000) throw new TeamScopeError('Invalid queue retry delay.')
    return this.dispatch.settle(claim, reason === 'authority_revoked' ? 'authority_revoked' : 'retry', delayMs)
  }

  subscribe(topic: string, handler: QueueHandler, options: { pollIntervalMs?: number; signal?: AbortSignal } = {}):
    QueueSubscription {
    if (isControlQueueTopic(topic)) throw new TeamScopeError('A content-free cadence requires subscribeControlTick.')
    return withoutTeamAuthority(() => createQueueSubscription({
      ...options, ttlSeconds: this.ttlSeconds,
      claim: () => this.dispatch.claim(topic, this.ttlSeconds, this.scopedPool),
      run: (item, signal) => item.authority.runWithFreshClaimAuthority(() => handler(item.job, {
        signal, runWithFreshClaimAuthority: item.authority.runWithFreshClaimAuthority,
      })),
      renew: (item) => this.dispatch.renew(item.job, this.ttlSeconds),
      settle: (item, outcome, delayMs) => this.dispatch.settle(item.job, outcome, delayMs),
    }))
  }

  subscribeControlTick(topic: string, handler: ControlTickHandler,
    options: { pollIntervalMs?: number; signal?: AbortSignal } = {}): QueueSubscription {
    if (!isControlQueueTopic(topic)) throw new TeamScopeError('The control cadence topic is not compiled.')
    const kind = CONTROL_QUEUE_TOPICS[topic].kind
    return withoutTeamAuthority(() => createQueueSubscription({
      ...options, ttlSeconds: 60,
      claim: () => this.dispatch.claimTick(kind),
      run: (item, signal) => this.dispatch.runTick(item, () => handler(Object.freeze({ topic, tickKind: item.tickKind,
        receiptId: item.receiptId, fence: item.fence, workerBootId: item.workerBootId }), { signal }), signal),
      renew: (item) => this.dispatch.renewTick(item),
      settle: (item) => this.dispatch.settleTick(item),
    }))
  }
}
