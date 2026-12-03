import { COMMS_CONTACT_AGENT_INTERNAL_PATH, CommsContactAgentRequestSchema } from '@nessie/schemas'
import { OutboxError } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import type { McpClientsRuntime } from '../../mcp/clients-runtime.js'
import { createClientsWorkspace } from '../../mcp/clients-workspace.js'
import { CrmRecordError } from '../../services/comms/crm-records/provider.js'
import { createCommsContactAgentOperation } from '../../services/comms/contacts/agent-operations.js'
import { sendContactActionError } from '../../services/comms/contacts/errors.js'
import { sendCustomerProviderError } from './customer-read.js'
import { sendMailboxConnectionRefusal } from '../mailbox-connections.js'
import { outreachRouteFailure } from './outreach-context.js'
import type { RouteDeps } from '../types.js'

/**
 * Internal worker transport. The browser routes retain their human-only gate.
 * `clients` is the MCP endpoint's own Clients runtime where the composition root has one.
 */
export const registerCommsContactAgentRoute = (app: FastifyInstance, deps: RouteDeps,
  clients?: McpClientsRuntime): void => {
  const execute = createCommsContactAgentOperation(deps, { workspace: createClientsWorkspace(deps, clients) })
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
      if (error instanceof OutboxError) return sendApiError(reply, error.status, error.code, error.message)
      if (error instanceof CrmRecordError) return sendApiError(reply, error.status, error.code, error.code,
        undefined, error.createAttemptState ? { createAttemptState: error.createAttemptState } : undefined)
      if (sendCustomerProviderError(reply, error)) return reply
      // An email account's own refusal: its code and its sentence, as its page shows them.
      if (sendMailboxConnectionRefusal(reply, error)) return reply
      if (input.action.operation === 'client_management') return outreachRouteFailure(reply, error)
      throw error
    }
  })
}
