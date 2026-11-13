import type { FastifyRequest } from 'fastify'
import { createT3GatewayBinding } from '@nessie/executor-manage'
import { resolvePublicOrigin } from '../../lib/public-origin.js'
import { createT3GatewayCredentialIngress } from '../../routes/t3-environment-auth-ingress.js'
import type { RouteDeps } from '../../routes/types.js'
import type { T3GatewayBinding } from '@nessie/t3-session-gateway'
import type { T3GatewayIngress } from './contracts.js'

/** Production composition: crypto admission and signed runtime routing stay with
 * their canonical owners. No callback, client routing field or default grants
 * authority. Every operation still crosses the broker's receipt/admission path.
 */
export const createT3SessionGatewayIngress = (deps: RouteDeps): T3GatewayIngress => {
  const credentials = createT3GatewayCredentialIngress(deps)
  const admit = async (kind: 'http' | 'rpc', request: FastifyRequest, signal: AbortSignal) => {
    signal.throwIfAborted()
    const publicOrigin = resolvePublicOrigin(request, deps.config)
    const lease = await credentials[kind](request, signal)
    let binding: T3GatewayBinding | undefined
    try {
      binding = await createT3GatewayBinding({ prisma: deps.prisma, humanAuthority: deps.humanAuthority,
        publicOrigin, encryptionKeyRing: deps.encryptionKeyRing }, lease, signal)
      const admitted = AbortSignal.any([signal, binding.invalidated])
      admitted.throwIfAborted()
      // Check the current signed runtime before upgrading a socket, not merely
      // after the original client has sent its first request.
      await binding.current(admitted)
      admitted.throwIfAborted()
      return binding
    } catch (error) {
      try { await binding?.close() } finally { lease.close() }
      throw error
    }
  }
  return {
    http: (request, signal) => admit('http', request, signal),
    rpc: (request, signal) => admit('rpc', request, signal),
  }
}
