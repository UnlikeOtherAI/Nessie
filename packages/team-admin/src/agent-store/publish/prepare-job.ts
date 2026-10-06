import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  AGENT_STORE_PREPARE_TOPIC,
  AgentStorePrepareJobPayloadSchema,
  agentStorePrepareJobKey,
  type AuthorizedActionContext,
  type MessageEmbedOrigin,
} from '@nessie/schemas'

/**
 * Asking the worker to prepare a version: rewrite what is pending and check
 * what is waiting. The job reads item states and nothing else, so the same
 * enqueue serves a new draft, a retry, a re-check after an edit and a restart.
 *
 * Enqueued inside the caller's transaction, so the item states it will read
 * and the job that reads them commit together — a write that rolls back leaves
 * no job, and a job never wakes before its write is visible. Every request is
 * its own job (`agentStorePrepareJobKey` carries the request id): a finished
 * job's key must not swallow the next edit's.
 */

/**
 * The publisher, with their session's UOA identity: a signing deployment
 * refuses the job's model call without it, so it is absent only where the
 * session has none.
 */
export const prepareJobOrigin = (actor: AuthorizedActionContext): MessageEmbedOrigin | null => {
  const uoaIdentity = actor.actionContext.uoaIdentity
  return actor.actor.actorType === 'user' && uoaIdentity ? { uoaIdentity, userId: actor.actor.actorId } : null
}

export const enqueueAgentStorePrepare = async (
  tx: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  version: { id: string; organizationId: string; teamId: string },
): Promise<void> => {
  const origin = prepareJobOrigin(actor)
  await enqueueQueueJob(tx, {
    idempotencyKey: agentStorePrepareJobKey({ requestId: actor.actionContext.requestId, versionId: version.id }),
    payload: AgentStorePrepareJobPayloadSchema.parse({
      organizationId: version.organizationId,
      teamId: version.teamId,
      versionId: version.id,
      ...(origin ? { origin } : {}),
    }),
    topic: AGENT_STORE_PREPARE_TOPIC,
  })
}
