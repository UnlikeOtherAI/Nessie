import type { FastifyInstance } from 'fastify'
import { LOCAL_INFERENCE_SOCKET_PATH } from '@nessie/local-inference-host'
import { LOCAL_INFERENCE_CHANNEL_BEAT_HEADER, LOCAL_INFERENCE_CHANNEL_PATH } from '@nessie/runtime'
import { LOCAL_INFERENCE_SOCKET_BEAT_HEADER } from '@nessie/schemas'

import { sendApiError } from '../lib/api.js'
import { attachLocalInferenceDaemonSocket } from '../services/local-inference-daemon-socket.js'
import { attachLocalInferenceWorkerChannel } from '../services/local-inference-worker-channel.js'
import type { RouteDeps } from './types.js'
import { registerLocalInferenceReceiptRoutes } from './local-inference-receipt-routes.js'

/**
 * The local-inference transport: one socket per host and one internal channel
 * per worker. Both are public only in the transport sense: a host proves its
 * machine key on its first message, a worker presents the internal service
 * secret before the upgrade.
 */
export const registerLocalInferenceAttemptRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerLocalInferenceReceiptRoutes(app, deps)
  const hub = deps.localInferenceRelay

  app.get(LOCAL_INFERENCE_SOCKET_PATH, { websocket: true, config: { public: true } }, (socket, request) => {
    attachLocalInferenceDaemonSocket(socket, {
      beatEnabled: request.headers[LOCAL_INFERENCE_SOCKET_BEAT_HEADER] === '1',
      config: deps.config, humanAuthority: deps.humanAuthority, encryptionKeyRing: deps.encryptionKeyRing, hub,
        prisma: deps.prisma,
      publicationReceipt: receipt => app.log.info({ ...receipt, event: 'local_inference.publication' },
        'Local inference publication receipt'),
    })
  })

  app.get(LOCAL_INFERENCE_CHANNEL_PATH, {
    websocket: true,
    config: { public: true },
    preValidation: async (request, reply) => {
      // Refused before the upgrade, and alike for a missing, wrong or
      // unconfigured secret: the channel is not an oracle for any of them.
      if (hub.authorizesWorker(request.headers.authorization)) return
      sendApiError(reply, 401, 'UNAUTHORIZED', 'Internal channel unavailable.')
      return reply
    },
  }, (socket, request) => {
    attachLocalInferenceWorkerChannel(socket, {
      beatEnabled: request.headers[LOCAL_INFERENCE_CHANNEL_BEAT_HEADER] === '1',
      frames: hub.frames,
      register: hub.addWorker,
    })
  })
}
