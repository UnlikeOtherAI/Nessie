import type { OutreachScope } from '@nessie/team-admin'

import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, newsletterScope } from '../clients-runtime.js'
import type { McpClientsRuntime } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext } from '../tool-context.js'

/** Paired programs borrow the caller's selected team; every workflow rechecks its own authority. */
export const withOutreach = async <T>(context: McpToolContext,
  required: 'clients_read' | 'clients_write' | 'clients_send',
  work: (clients: McpClientsRuntime, scope: OutreachScope) => Promise<T>) => {
  requireScope(context.scopes, required)
  const clients = context.clients
  if (!clients?.outreach) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => {
    const team = await newsletterScope(context.prisma, context.actorContext)
    if (!team) return NOT_IN_CLIENTS
    return work(clients, { ...team, actorContext: context.actorContext })
  })
}
