import { randomUUID } from 'node:crypto'
import * as Schema from 'effect/Schema'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { EnvironmentInternalError,
  ORCHESTRATION_PROTOCOL_HEADER } from '@nessie/t3-session-source/contracts'
import { ExecutorT3HttpEndpoints, httpError, type ExecutorT3HttpEndpoint } from '@nessie/executor-protocol/t3-session'
import { dispatchT3Http } from '../services/t3-session-gateway/dispatch.js'
import { t3GatewayCredentialFailure } from '../services/t3-session-gateway/credential-failure.js'
import { T3_ENVIRONMENT_MOUNT, T3GatewayTransportError,
  type T3GatewayIngress } from '../services/t3-session-gateway/contracts.js'

/** Raw source failures, including admission failures; never serialize an arbitrary exception. */
export const sendT3HttpFailure = (reply: FastifyReply, endpoint: ExecutorT3HttpEndpoint, error: unknown) => {
  const credentialFailure = t3GatewayCredentialFailure(error)
  if (credentialFailure) {
    return reply.code(credentialFailure.status).header('cache-control', 'no-store').send(credentialFailure.body)
  }
  // Effect HttpApiSchemaError responds to malformed params/headers/query with
  // an empty 400. It is not an application invalid-history-cursor failure.
  if (error instanceof T3GatewayTransportError && error.code === 'invalid_request') {
    return reply.code(400).header('cache-control', 'no-store').send()
  }
  const codec = httpError(ExecutorT3HttpEndpoints[endpoint])
  const failure = Schema.is(Schema.toType(codec))(error) ? error
    : new EnvironmentInternalError({ code: 'internal_error', reason: 'internal_error', traceId: randomUUID() })
  const status = [...codec.members].find(schema => Schema.is(Schema.toType(schema))(failure))
    ?.ast.annotations?.httpApiStatus
  return reply.code(typeof status === 'number' ? status : 500).header('cache-control', 'no-store')
    .send(Schema.encodeSync(Schema.toCodecJson(codec))(failure))
}

/** Parent composition supplies canonical directory/auth + broker; no fallback route is installed. */
export const registerT3EnvironmentHttp = (app: FastifyInstance, ingress: T3GatewayIngress): void => {
  for (const endpoint of Object.keys(ExecutorT3HttpEndpoints) as ExecutorT3HttpEndpoint[]) {
    const descriptor = ExecutorT3HttpEndpoints[endpoint]
    app.get(`${T3_ENVIRONMENT_MOUNT}${descriptor.path}`, { config: { public: true } }, async (request, reply) => {
      const controller = new AbortController()
      const abort = () => controller.abort()
      request.raw.once('aborted', abort)
      reply.raw.once('close', abort)
      let binding: Awaited<ReturnType<T3GatewayIngress['http']>> | undefined
      try {
        binding = await ingress.http(request, controller.signal)
        const signal = AbortSignal.any([controller.signal, binding.invalidated])
        const params = request.params as { routeKey: string; threadId?: string }
        const result = await dispatchT3Http(binding, endpoint, {
          ...(descriptor.params ? { params: { threadId: params.threadId } } : {}),
          ...(descriptor.query ? { query: request.query } : {}),
          headers: { [ORCHESTRATION_PROTOCOL_HEADER]: request.headers[ORCHESTRATION_PROTOCOL_HEADER] },
        }, signal)
        // Credentials and arbitrary host headers cannot leak from the inner lane.
        reply.header('cache-control', 'no-store').header(ORCHESTRATION_PROTOCOL_HEADER, '2')
        return reply.code(result.status).send(result.body)
      } catch (error) {
        if (!controller.signal.aborted) return sendT3HttpFailure(reply, endpoint, error)
      } finally {
        request.raw.off('aborted', abort)
        reply.raw.off('close', abort)
        await binding?.close()
      }
    })
  }
}
