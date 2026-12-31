import type { FastifyRequest } from 'fastify'
import type { TaskEventOrigin } from '@nessie/schemas'

import { productCallerId } from '../services/product-delegation/caller.js'

/**
 * The origin a ticket change made through this request carries, from the
 * credential the global auth hook verified — never from anything the caller
 * sent. It is an allowlist, like `PERSON_MESSAGE_AUTHORSHIP`: only a person's
 * own session token is `session`, and of the ticket changes made through a
 * request only a `session` one can start or steer an agent's ticket work
 * (docs/standards/ticket-work.md). A person's chat message passed on to the
 * work is no such change: it is their steer, a connected app's message for
 * them included, and `dispatchTicketThreadMessage` writes its origin.
 *
 * An agent access credential (the MCP surface) or a voice device credential
 * is a `token` naming that credential, and another product's call is one
 * naming the product; a request the hook did not authenticate at all is
 * `system`, which starts nothing.
 */
export const taskEventOriginFor = (
  request: Pick<FastifyRequest, 'authenticatedWith' | 'agentCredential' | 'productDelegation' | 'voiceCredential'>,
): TaskEventOrigin => {
  if (request.agentCredential) return { kind: 'token', keyId: request.agentCredential.id }
  if (request.productDelegation) return { kind: 'token', keyId: productCallerId(request.productDelegation.product) }
  if (request.voiceCredential) return { kind: 'token', keyId: request.voiceCredential.id }
  if (request.authenticatedWith === 'session') return { kind: 'session' }
  return { kind: 'system' }
}
