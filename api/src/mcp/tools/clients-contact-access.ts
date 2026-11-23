import type { ContactServiceDeps } from '../../services/comms/contacts/deps.js'
import { publishContactChange } from '../../services/comms/contacts/realtime.js'
import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext } from '../tool-context.js'

export const withContacts = async <T>(context: McpToolContext, scope: 'clients_read' | 'clients_write',
  work: (contacts: ContactServiceDeps) => Promise<T>) => {
  requireScope(context.scopes, scope)
  const contacts = context.clients?.contacts
  if (!contacts) return CLIENTS_UNAVAILABLE
  return clientsCall(() => work(contacts))
}

export const contactPublisher = (context: McpToolContext) => async (organizationId: string, teamId: string) => {
  try {
    if (context.realtime) await publishContactChange(context.realtime, organizationId, teamId)
  } catch (error) {
    console.warn('Contact update broadcast failed', error)
  }
}
