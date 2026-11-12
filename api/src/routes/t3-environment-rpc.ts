import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ORCHESTRATION_PROTOCOL_QUERY_PARAM } from '@nessie/t3-session-source/contracts'
import { SocketFrameParts } from '@nessie/t3-session-source/engine'
import { T3_ENVIRONMENT_MOUNT, T3GatewayTransportError, type T3GatewayBinding,
  type T3GatewayIngress } from '../services/t3-session-gateway/contracts.js'
import { serveT3RpcSocket } from '../services/t3-session-gateway/rpc.js'
import { T3SocketWire } from '../services/t3-session-gateway/socket-wire.js'
import { sendT3HttpFailure } from './t3-environment-http.js'

export const registerT3EnvironmentRpc = (app: FastifyInstance, ingress: T3GatewayIngress): void => {
  // Request-local bridge across Fastify's pre-upgrade hook. No authority is cached
  // across requests, replicas or sockets. The broker owns all durable state.
  const admitted = new WeakMap<FastifyRequest, T3GatewayBinding>()
  app.get(`${T3_ENVIRONMENT_MOUNT}/ws`, {
    websocket: true, config: { public: true },
    preValidation: async (request, reply) => {
      const controller = new AbortController()
      const abort = () => controller.abort()
      request.raw.once('aborted', abort)
      try {
        const query = request.query as Record<string, unknown>
        if (query[ORCHESTRATION_PROTOCOL_QUERY_PARAM] !== '2') {
          return reply.code(426).header('cache-control', 'no-store').send({
            code: 'orchestration_protocol_incompatible',
            message: 'Update this client to one that supports orchestration protocol 2.',
            orchestrationProtocolVersion: 2,
          })
        }
        if (request.headers.upgrade?.toLowerCase() !== 'websocket') throw new T3GatewayTransportError('invalid_request')
        const binding = await ingress.rpc(request, controller.signal)
        if (binding.invalidated.aborted || controller.signal.aborted) {
          await binding.close()
          throw new T3GatewayTransportError('unavailable')
        }
        admitted.set(request, binding)
      } catch (error) {
        return sendT3HttpFailure(reply, 'shellSnapshot', error)
      } finally { request.raw.off('aborted', abort) }
    },
    onResponse: async request => {
      const binding = admitted.get(request)
      admitted.delete(request)
      await binding?.close()
    },
  }, (socket, request) => {
    const binding = admitted.get(request)
    admitted.delete(request)
    if (!binding) { socket.close(1008); return }
    const query = request.query as Record<string, unknown>
    const wire = new T3SocketWire(socket, query[SocketFrameParts.SOCKET_FRAME_PARTS_QUERY_PARAM] === '1')
    void serveT3RpcSocket(wire, binding).catch(() => wire.close(1013))
  })
}
