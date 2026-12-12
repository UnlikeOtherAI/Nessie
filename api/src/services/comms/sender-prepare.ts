import type { AuthorizedActionContext, CommsSenderRequestSchema } from '@nessie/schemas'
import type { z } from 'zod'

import type { RouteDeps } from '../../routes/types.js'
import { deliverCreatedMessage } from '../message-delivery.js'
import { requestCommsSenderReply } from './sender-request.js'

/** Post the operator's instruction and deliver its internal thread event. */
export type CommsSenderPrepare = (
  actor: AuthorizedActionContext, conversationId: string, identityId: string,
  input: z.infer<typeof CommsSenderRequestSchema>,
) => Promise<{ threadId: string; messageId: string } | null>

export const prepareCommsSenderRequest = (
  deps: RouteDeps, log: Parameters<typeof deliverCreatedMessage>[1]['log'],
): CommsSenderPrepare => async (actor, conversationId, identityId, input) => {
  const sent = await requestCommsSenderReply(deps.prisma, actor, conversationId, identityId, input,
    deps.uoaIdentityDirectory, { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver })
  if (!sent) return null
  if (sent.result.kind === 'created') await deliverCreatedMessage(deps,
    { actorContext: actor, log, result: sent.result, thread: sent.thread })
  return { threadId: sent.threadId, messageId: sent.messageId }
}
