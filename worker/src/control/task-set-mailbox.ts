import { isDeepStrictEqual } from 'node:util'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, TaskSetDisclosureSchema, TaskSetReceiverSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { TaskSetBlocked } from '../task-sets/state.js'
import { assertTaskSetDeliveryDestination } from '../task-sets/delivery.js'

/** Revalidate the captured task-set capability at delivery, including after a mailbox retry. */
export const authorizeTaskSetMailbox = async (prisma: PrismaClient, mail: {
  taskSetId: string; organizationId: string; actorId: string | null; actorType: string | null;
  toAgentId: string; channelId: string | null; basis: unknown; disclosureSources: unknown; uoaIdentity: unknown;
}, preparedActor?: AuthorizedActionContext): Promise<'ready' | 'paused'> => {
  const set = await prisma.taskSet.findFirst({ where: {
    id: mail.taskSetId, organizationId: mail.organizationId, ownerUserId: mail.actorId ?? '',
  } })
  if (!set || mail.actorType !== 'user' || set.status === 'cancelled') {
    throw new TaskSetBlocked('delivery_unauthorized')
  }
  if (set.status === 'paused') return 'paused'
  const receiver = TaskSetReceiverSchema.parse(set.receiver)
  if (receiver.agentId !== mail.toAgentId || receiver.channelId !== mail.channelId) {
    throw new TaskSetBlocked('delivery_destination_changed')
  }
  const actor = AuthorizedActionContextSchema.parse(set.launchOrigin)
  if (!isDeepStrictEqual(actor.actionContext.uoaIdentity ?? null, mail.uoaIdentity ?? null)) {
    throw new TaskSetBlocked('delivery_identity_changed')
  }
  const disclosure = TaskSetDisclosureSchema.parse({
    classified: true, basisScopes: mail.basis, disclosureSources: mail.disclosureSources,
  })
  const saved = TaskSetDisclosureSchema.parse((set.outputState as { disclosure?: unknown } | null)?.disclosure)
  if (!isDeepStrictEqual(disclosure, saved)) throw new TaskSetBlocked('delivery_disclosure_changed')
  // The same check as enqueue requires both current owner and receiving-agent source authority.
  if (preparedActor && (preparedActor.actor.actorType !== 'user'
    || preparedActor.actor.actorId !== set.ownerUserId
    || preparedActor.tenant.organizationId !== set.organizationId
    || !isDeepStrictEqual(preparedActor.actionContext.uoaIdentity ?? null, actor.actionContext.uoaIdentity ?? null))) {
    throw new Error('Task set delivery identity changed.')
  }
  await assertTaskSetDeliveryDestination(prisma, set, preparedActor ?? actor, disclosure)
  return 'ready'
}
