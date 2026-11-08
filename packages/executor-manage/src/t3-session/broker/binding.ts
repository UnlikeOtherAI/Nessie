import { randomUUID } from 'node:crypto'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { ExecutorT3HttpRequest } from '@nessie/schemas/t3-session'
import { createT3BrokerAuthorization, type T3BrokerAuthorityServices } from './authority.js'
import { executeT3Operation, openT3Subscription, exchangeT3Resource,
  type T3BrokerContext, type T3FiniteRequest, type T3StreamRequest } from './operations.js'
import type { createT3CredentialLease } from '../authorization/credential-lease.js'
import { captureT3CredentialReference } from '../authorization/credential-access.js'
import { createT3GatewayInitiation } from '../authorization/operation-initiation.js'
import { createT3RuntimeLease } from './runtime-lease.js'
import { requireT3 } from './validation.js'
import { cancelT3Reader } from './reader.js'

export type T3BrokerLease = Omit<T3BrokerContext, 'readerId'> & { close(): Promise<void> }
export interface T3GatewayBrokerBinding {
  invalidated: AbortSignal;
  current: T3BrokerContext['current'];
  http(request: ExecutorT3HttpRequest, signal: AbortSignal): ReturnType<typeof exchangeT3Resource>;
  finite(request: T3FiniteRequest, signal: AbortSignal): ReturnType<typeof executeT3Operation>;
  stream(request: T3StreamRequest, signal: AbortSignal): ReturnType<typeof openT3Subscription>;
  close(): Promise<void>;
}

/** Accepts the actual crypto lease. Generation comes only from a current signed
 * daemon announcement of its held runtime, never from the client routing DTO.
 */
export async function createT3GatewayBinding(
  deps: T3BrokerAuthorityServices & { encryptionKeyRing: EncryptionKeyRingInput },
  lease: ReturnType<typeof createT3CredentialLease>, signal: AbortSignal,
): Promise<T3GatewayBrokerBinding> {
  signal.throwIfAborted()
  const first = await lease.current('read')
  signal.throwIfAborted()
  const initiation = createT3GatewayInitiation(first)
  const runtime = await createT3RuntimeLease(deps.prisma, first.admission,
    AbortSignal.any([signal, lease.invalidated])).catch(error => { lease.close(); throw error })
  runtime.invalidated.addEventListener('abort', () => { lease.close() }, { once: true })
  return createT3BrokerBinding(deps, {
    credential: captureT3CredentialReference(first),
    initiation,
    invalidated: runtime.invalidated,
    current: async signal => {
      signal.throwIfAborted()
      const principal = await lease.current('read')
      signal.throwIfAborted()
      requireT3(principal.admission.executorId === first.admission.executorId
        && principal.admission.environmentId === first.admission.environmentId
        && principal.admission.connectionEpoch === first.admission.connectionEpoch, 'T3_DELIVERY_FENCED')
      const routing = await runtime.current(signal)
      signal.throwIfAborted()
      return routing
    },
    close: async () => { runtime.close(); lease.close() },
  })
}

/** Production gateway adapter; the credential still undergoes T08 admission for
 * every original request. Lease routing/invalidations never confer authority.
 */
export function createT3BrokerBinding(deps: T3BrokerAuthorityServices & { encryptionKeyRing: EncryptionKeyRingInput },
  lease: T3BrokerLease): T3GatewayBrokerBinding {
  const closed = new AbortController()
  const invalidated = AbortSignal.any([lease.invalidated, closed.signal])
  const context: T3BrokerContext = { credential: lease.credential, readerId: randomUUID(), invalidated,
    ...(lease.initiation ? { initiation: lease.initiation } : {}),
    current: signal => lease.current(AbortSignal.any([signal, invalidated])) }
  const broker = { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    authorization: createT3BrokerAuthorization(deps) }
  const pending = new Set<Promise<void>>()
  const watch = async <T>(work: () => Promise<T>) => {
    invalidated.throwIfAborted()
    let finish!: () => void
    const done = new Promise<void>(resolve => { finish = resolve })
    pending.add(done)
    try { return await work() } finally { pending.delete(done); finish() }
  }
  let closing: Promise<void> | undefined
  return {
    invalidated,
    current: context.current,
    http: (request: ExecutorT3HttpRequest, signal: AbortSignal) =>
      watch(() => exchangeT3Resource(broker, context, request, signal)),
    finite: (request: T3FiniteRequest, signal: AbortSignal) =>
      watch(() => executeT3Operation(broker, context, request, signal)),
    async *stream(request: T3StreamRequest, signal: AbortSignal) {
      invalidated.throwIfAborted()
      yield* openT3Subscription(broker, context, request, signal)
    },
    close(): Promise<void> {
      closing ??= (async () => {
        closed.abort()
        try {
          await cancelT3Reader(broker, context.readerId)
          await Promise.allSettled([...pending])
        } finally { await lease.close() }
      })()
      return closing
    },
  }
}
