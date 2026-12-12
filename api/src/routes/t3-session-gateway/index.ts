import type { FastifyInstance } from 'fastify'
import { registerT3EnvironmentHttp } from '../t3-environment-http.js'
import { registerT3EnvironmentRpc } from '../t3-environment-rpc.js'
import type { T3GatewayIngress } from './contracts.js'

export { createT3SessionGatewayIngress } from './ingress.js'

/** Call only with the integrated canonical ingress/broker, never an allow-all adapter. */
export const registerT3SessionGateway = (app: FastifyInstance, ingress: T3GatewayIngress): void => {
  registerT3EnvironmentHttp(app, ingress)
  registerT3EnvironmentRpc(app, ingress)
}
