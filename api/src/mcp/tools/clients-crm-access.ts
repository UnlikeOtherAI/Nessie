import { CrmRecordError } from '../../services/comms/crm-records/provider.js'
import type { McpCrmRuntime } from '../clients-crm-runtime.js'
import { CLIENTS_UNAVAILABLE, clientsCall, newsletterScope, NOT_IN_CLIENTS } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext } from '../tool-context.js'

type McpCrmScope = { provider: 'deepcrm'; teamId: string }

/** The connection has admitted this human in one team; CRM rechecks its native authority per operation. */
export const withCrm = async <T>(context: McpToolContext, required: 'clients_read' | 'clients_write',
  work: (crm: McpCrmRuntime, scope: McpCrmScope) => Promise<T>) => {
  requireScope(context.scopes, required)
  if (!context.clients?.crm) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => {
    const selected = await newsletterScope(context.prisma, context.actorContext)
    if (!selected) return NOT_IN_CLIENTS
    try { return await work(context.clients!.crm!, { provider: 'deepcrm', teamId: selected.teamId }) }
    catch (error) {
      if (error instanceof CrmRecordError) return { code: error.code, error: error.code,
        ...(error.createAttemptState ? { details: { createAttemptState: error.createAttemptState } } : {}),
        ...(error.rowIndex !== undefined ? { details: { rowIndex: error.rowIndex } } : {}) }
      throw error
    }
  })
}
