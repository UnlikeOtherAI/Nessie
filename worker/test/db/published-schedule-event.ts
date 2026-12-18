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
  // This is a new publication after the test edited the trigger. A legacy
  // job without acceptance time cannot exercise authority granted by edits.
  const [clock] = await prisma.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AS at`
  const acceptedAt = new Date(clock!.at.getTime() + 1).toISOString()
  const event = { acceptedAt, eventType: 'local-test', source: 'event:local-test', payload: {}, actorContext:
    AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: ownerUserId, roles: ['admin'] },
      tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID() } }) }
  const origin = await prisma.queueJob.create({ data: { topic: 'trigger.event.dispatch', payload: event } })
  try { await dispatchEventTriggers(prisma, event, {}, undefined, origin.id) }
  finally { await prisma.queueJob.delete({ where: { id: origin.id } }) }
}
