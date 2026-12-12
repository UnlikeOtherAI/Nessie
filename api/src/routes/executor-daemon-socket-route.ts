import { authorizeExecutorDaemonSocket, executorDaemonSocketIsCurrent } from '@nessie/executor-manage'
import { EXECUTOR_DAEMON_SOCKET_PATH } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

import { attachExecutorDaemonSocket } from '../services/executor-daemon-socket.js'
import type { RouteDeps } from './types.js'

/**
 * The daemon doorbell (docs/executor-protocol/live-sessions.md). Public only in
 * the transport sense, like the local-inference host socket: the daemon proves
 * its machine key with its first message, the same signed body as its
 * commands poll, and nothing else is accepted. As a public GET the upgrade
 * counts against the `publicRouteIp` floor.
 */
export const registerExecutorDaemonSocketRoute = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get(EXECUTOR_DAEMON_SOCKET_PATH, { websocket: true, config: { public: true } }, (socket, request) => {
    attachExecutorDaemonSocket(socket, {
      hub: deps.executorDaemonWake,
      authorize: (credential) => authorizeExecutorDaemonSocket(deps.prisma, credential),
      isCurrent: (executorId, epoch) => executorDaemonSocketIsCurrent(deps.prisma, executorId, epoch),
      log: (message) => request.log.warn(message),
    })
  })
}
