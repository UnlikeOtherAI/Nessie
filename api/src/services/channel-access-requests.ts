import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { projectInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { actorHumanAssuranceResolver } from '@nessie/runtime'
import { ensureDefaultThread, listLiveTeamPeople } from '@nessie/team-admin'
import { isCurrentTeamParticipant, lockParticipationChannel } from './channel-participation.js'
import { recordAuditEventInTransaction } from './audit.js'

export const pendingRequestWhere = (channelId: string, userId: string): Prisma.MessageWhereInput => ({
  thread: { channelId }, userId, role: 'system', deletedAt: null,
  metadata: { path: ['channelAccess'], equals: 'requested' },
})

const writeNotice = async (tx: Prisma.TransactionClient, threadId: string, userId: string,
  metadata: Prisma.InputJsonObject, content: string) => {
  const id = randomUUID()
  // Allow exactly this system event in an announcement-only channel.
  await tx.$queryRaw`SELECT set_config('nessie.channel_access_notice', ${id}, true)`
  return tx.message.create({ data: { id, threadId, userId, role: 'system', metadata, content } })
}

// Call with the channel row locked so the request and both entry points for granting it agree.
export const admitChannelMember = async (tx: Prisma.TransactionClient, actorContext: AuthorizedActionContext,
  channelId: string, userId: string) => {
  const added = await tx.channelMember.createMany({ data: [{ channelId, userId }], skipDuplicates: true })
  if (!added.count) return null
  const request = await tx.message.findFirst({ where: pendingRequestWhere(channelId, userId),
    select: { id: true, threadId: true } })
  // Admitting someone and the record of it are kept together, or neither is.
  await recordAuditEventInTransaction(tx, { actorContext, action: 'channel.member_added', resourceId: channelId,
    resourceType: 'channel', outcome: 'success',
    metadata: { memberUserId: userId, ...(request ? { requestId: request.id } : {}) } })
  if (!request) return null
  await tx.message.update({ where: { id: request.id }, data: { metadata: { channelAccess: 'requestClosed' } } })
  if (actorContext.actor.actorType !== 'user') return null
  return writeNotice(tx, request.threadId, actorContext.actor.actorId,
    { channelAccess: 'granted', requesterId: userId, requestId: request.id }, 'Granted channel access.')
}

export const changeChannelAccess = async (prisma: PrismaClient, actorContext: AuthorizedActionContext,
  channelId: string, requestId?: string) => {
  const scope = { channelId, userId: actorContext.actor.actorId, organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant), actorContext }
  if (!await isCurrentTeamParticipant(prisma, scope)) return null
  // Check the requester's live team membership before the transaction. A client
  // selects a request, never the identity it would like to admit.
  const request = requestId ? await prisma.message.findFirst({ where: { id: requestId, role: 'system',
    thread: { channelId, channel: {
      organizationId: scope.organizationId, members: { some: { userId: scope.userId } },
    } },
    deletedAt: null }, select: { userId: true } }) : null
  if (requestId) {
    if (!request?.userId) return null
    const people = await listLiveTeamPeople(prisma, { ...scope, uoaIdentity: actorContext.actionContext.uoaIdentity },
      { assuranceResolver: actorHumanAssuranceResolver(actorContext) })
    const requester = people.find(person => person.userId === request.userId)
    if (!requester) return null
    if (requester.isGuest && !await prisma.channel.count({
      where: {
        id: channelId,
        project: {
          is: {
            channelRoot: false,
            ...projectInTeamWhere(scope.teamId, null),
            members: { some: { userId: requester.userId } },
          },
        },
      },
    })) return null
  }
  return prisma.$transaction(async tx => {
    const channel = await lockParticipationChannel(tx, scope, 'protected')
    if (!channel) return null
    const [member] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM channel_members
      WHERE channel_id = ${channelId}::uuid AND user_id = ${scope.userId}::uuid FOR SHARE`
    const threadId = await ensureDefaultThread(tx, channelId)
    if (!requestId) {
      if (member || await tx.message.findFirst({
        where: pendingRequestWhere(channelId, scope.userId), select: { id: true },
      })) {
        return { message: null }
      }
      const message = await writeNotice(tx, threadId, scope.userId, { channelAccess: 'requested' },
        'Requested channel access.')
      return { message }
    }
    if (!member || !request?.userId) return null
    const targetId = request.userId
    const event = await tx.message.findFirst({ where: {
      id: requestId, threadId, userId: targetId, role: 'system', deletedAt: null,
    }, select: { metadata: true } })
    const metadata = event?.metadata
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
    if (metadata.channelAccess === 'requestClosed') return { message: null }
    if (metadata.channelAccess !== 'requested') return null
    return { message: await admitChannelMember(tx, actorContext, channelId, targetId) }
  })
}
