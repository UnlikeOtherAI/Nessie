import type { FastifyRequest } from 'fastify'
import type { T3GatewayBinding } from '@nessie/t3-session-gateway'

/** No default implementation: registration requires the actual canonical ingress. */
export interface T3GatewayIngress {
  /** Resolve the mounted key, validate credential/proof and selected team. */
  http(request: FastifyRequest, signal: AbortSignal): Promise<T3GatewayBinding>
  /** Consume the one-use RPC ticket for the exact public URL before upgrade. */
  rpc(request: FastifyRequest, signal: AbortSignal): Promise<T3GatewayBinding>
}
