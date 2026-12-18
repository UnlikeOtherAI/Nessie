import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'

export async function publishScheduleEvent(
  prisma: PrismaClient, seed: { channelId: string; organizationId: string }, ownerUserId: string,
) {
  // Published events take their publisher authority from the original queue job.
  const { organizationId, channelId } = seed
  const { teamId } = await prisma.channel.findUniqueOrThrow({ where: { id: channelId } })
  await prisma.organizationMember.updateMany({ where: { organizationId, userId: ownerUserId }, data: { role: 'admin' } })
  const event = { eventType: 'local-test', source: 'event:local-test', payload: {}, actorContext:
    AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: ownerUserId, roles: ['admin'] },
      tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID() } }) }
  const origin = await prisma.queueJob.create({ data: { topic: 'trigger.event.dispatch', payload: event } })
  try { await dispatchEventTriggers(prisma, event, {}, undefined, origin.id) }
  finally { await prisma.queueJob.delete({ where: { id: origin.id } }) }
}
