import type { PrismaClient } from '@prisma/client'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import { resolveT3BrokerRouting } from './routing.js'
import { resolveT3InspectionRouting } from './inspection-routing.js'
import { requireT3, T3BrokerError } from './validation.js'

/** Socket liveness observes the same signed runtime registry as operations.
 * It confers no command/source permission. One serial check runs at most every
 * five seconds; a stalled check invalidates the lease after five more seconds.
 */
export async function createT3RuntimeLease(prisma: PrismaClient,
  target: { executorId: string; environmentId: string; connectionEpoch: string }, signal: AbortSignal) {
  return createRuntimeLease(prisma, target, signal, 'retained')
}

export async function createT3InspectionRuntimeLease(prisma: PrismaClient,
  target: { executorId: string; environmentId: string; connectionEpoch: string }, signal: AbortSignal) {
  return createRuntimeLease(prisma, target, signal, 'source-inspection')
}

async function createRuntimeLease(prisma: PrismaClient,
  target: { executorId: string; environmentId: string; connectionEpoch: string }, signal: AbortSignal,
  role: 'retained' | 'source-inspection') {
  const controller = new AbortController()
  const invalidated = AbortSignal.any([signal, controller.signal])
  let timer: ReturnType<typeof setTimeout> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let pending: Promise<Awaited<ReturnType<typeof resolveT3BrokerRouting>>> | undefined
  let generation: string | undefined
  const close = () => {
    if (timer) clearTimeout(timer)
    if (deadline) clearTimeout(deadline)
    invalidated.removeEventListener('abort', close)
    controller.abort(new T3BrokerError('T3_RUNTIME_UNAVAILABLE'))
  }
  invalidated.addEventListener('abort', close, { once: true })
  const check = () => {
    invalidated.throwIfAborted()
    if (pending) return pending
    deadline = setTimeout(close, 5_000)
    deadline.unref()
    pending = prisma.$transaction(async tx => {
      await lockExecutorConnection(tx, target.executorId)
      const routing = await (role === 'source-inspection'
        ? resolveT3InspectionRouting(tx, target) : resolveT3BrokerRouting(tx, target))
      invalidated.throwIfAborted()
      requireT3(generation === undefined || routing.runtimeGeneration === generation, 'T3_DELIVERY_FENCED')
      generation = routing.runtimeGeneration
      return routing
    }, { maxWait: 1_000, timeout: 4_000 }).catch(error => {
      close()
      throw error
    }).finally(() => {
      if (deadline) clearTimeout(deadline)
      pending = undefined
    })
    return pending
  }
  const schedule = () => {
    if (invalidated.aborted) return
    timer = setTimeout(() => {
      if (invalidated.aborted) return
      void check().then(schedule, () => undefined)
    }, 5_000)
    timer.unref()
  }
  try { await check(); schedule() } catch (error) { close(); throw error }
  return {
    invalidated,
    async current(caller: AbortSignal) {
      caller.throwIfAborted()
      const routing = await check()
      caller.throwIfAborted()
      invalidated.throwIfAborted()
      return routing
    },
    close,
  }
}
