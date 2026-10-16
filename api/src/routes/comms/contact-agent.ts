import { COMMS_CONTACT_AGENT_INTERNAL_PATH, CommsContactAgentRequestSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { CrmRecordError } from '../../services/comms/crm-records/provider.js'
import { createCommsContactAgentOperation } from '../../services/comms/contacts/agent-operations.js'
import { sendContactActionError } from './contact-http.js'
import { sendCustomerProviderError } from './customer-read.js'
import type { ContactRouteDeps } from './contacts.js'

/** Internal worker transport. The browser routes retain their human-only gate. */
export const registerCommsContactAgentRoute = (app: FastifyInstance, deps: ContactRouteDeps): void => {
  const execute = createCommsContactAgentOperation({
    prisma: deps.prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrmMcpUrl: deps.config.integrations.deepCrmMcpUrl,
    deepCrmMcpIdentity: deps.deepCrmMcpIdentity,
    realtimeHub: deps.realtimeHub,
  })
  app.post(COMMS_CONTACT_AGENT_INTERNAL_PATH, {
    config: { public: true },
    preValidation: async (request, reply) => {
      if (deps.localInferenceRelay.authorizesWorker(request.headers.authorization)) return
      return sendApiError(reply, 401, 'UNAUTHORIZED', 'Internal operation unavailable.')
    },
  }, async (request, reply) => {
    const input = parseInput(CommsContactAgentRequestSchema, request.body, reply)
    if (!input) return reply
    try {
      return createApiResponse(await execute(input))
    } catch (error) {
      if (sendContactActionError(reply, error)) return reply
      if (error instanceof CrmRecordError) return sendApiError(reply, error.status, error.code, error.code)
      if (sendCustomerProviderError(reply, error)) return reply
      throw error
    }
  })
}
