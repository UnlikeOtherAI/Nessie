import { Prisma, type PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { notificationPreview, publishMessageEnvelope, freshTeamAuthority,
  type MessageEnvelopePublisher } from '@nessie/runtime'
import { isAdminRole, parseChannelId,
  type AnnouncementReminderJobPayload } from '@nessie/schemas'
import { ensureDefaultThread, isAnnouncementAdministrator } from '@nessie/team-admin'
import { findWorkerTeamMember, readWorkerTeamDirectory } from '../authority/team-directory.js'

type ReminderDeps = { prisma: PrismaClient; realtimeTransport: MessageEnvelopePublisher | null }

export const handleAnnouncementReminders = async (
  deps: ReminderDeps,
  payload: AnnouncementReminderJobPayload,
): Promise<void> => {
  const { prisma } = deps
  const message = await prisma.message.findFirst({
    where: { id: payload.messageId, userId: payload.senderUserId,
      requiresConfirmation: true, deletedAt: null,
      thread: { channel: { organizationId: payload.organizationId } },
    },
    select: { id: true, threadId: true, userId: true,
      thread: { select: { channel: { select: {
        id: true, organizationId: true, projectId: true, teamId: true,
        type: true, systemChannelType: true,
        project: { select: { channelRoot: true } },
      } } } },
    },
  })
  if (!message) return
  const channel = message.thread.channel
  const markOutstandingError = async (reason: string): Promise<void> => {
    await prisma.announcementDelivery.updateMany({
      where: { messageId: message.id, acknowledgedAt: null, reminderMessageId: null,
        reminderClaimedAt: { not: null } },
      data: { reminderError: reason },
    })
  }
  const senderCanRemind = async (): Promise<boolean> => {
    if (!(await prisma.channelMember.count({ where: {
      channelId: channel.id, userId: payload.senderUserId,
    } }))) return false
    const authority = await freshTeamAuthority()
    const { scope } = authority
    if (scope.organizationId !== payload.organizationId || scope.teamId !== channel.teamId
      || scope.principalKind !== 'user' || scope.principalId !== payload.senderUserId) return false
    return isAnnouncementAdministrator({
      channelType: channel.type, systemChannelType: channel.systemChannelType,
      isOrganizationAdmin: isAdminRole(authority.organizationRole),
      externalOrgId: scope.externalOrganizationId, externalTeamId: scope.externalTeamId,
      ...(scope.externalTeamId && authority.teamRole
        ? { uoaTeamRoles: { [scope.externalTeamId]: authority.teamRole } }
        : { localTeamRole: authority.teamRole ?? undefined }),
    })
  }
  const senderAdmin = await senderCanRemind()
  if (!senderAdmin) {
    await markOutstandingError('Sender can no longer remind from this channel')
    return
  }

  const receipts = await prisma.announcementDelivery.findMany({
    where: { messageId: message.id, acknowledgedAt: null,
      reminderClaimedAt: { not: null }, reminderMessageId: null },
    select: { id: true, recipientUoaSub: true, recipientUserId: true },
  })
  const directory = await readWorkerTeamDirectory()
  const userBySubject = new Map(directory.flatMap((member) => member.uoaSubject
    ? [[member.uoaSubject, member.userId] as const] : []))
  for (const receipt of receipts) {
    if (!(await senderCanRemind())) {
      await markOutstandingError('Sender can no longer remind from this channel')
      return
    }
    const recipientUserId = receipt.recipientUserId
      ?? (receipt.recipientUoaSub ? userBySubject.get(receipt.recipientUoaSub) : undefined)
    if (!recipientUserId || recipientUserId === payload.senderUserId) continue
    if (!await findWorkerTeamMember(recipientUserId)) {
      await prisma.announcementDelivery.updateMany({
        where: { id: receipt.id, acknowledgedAt: null, reminderMessageId: null },
        data: { reminderError: 'Recipient is no longer in the original team' },
      })
      continue
    }

    try {
      const sent = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`
          SELECT id FROM announcement_deliveries WHERE id = ${receipt.id}::uuid FOR UPDATE
        `)
        const activeMessage = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id FROM messages WHERE id = ${message.id}::uuid
            AND deleted_at IS NULL FOR SHARE
        `)
        if (activeMessage.length === 0) return null
        const current = await tx.announcementDelivery.findUnique({
          where: { id: receipt.id },
          select: { acknowledgedAt: true, reminderMessageId: true, reminderClaimedAt: true },
        })
        if (!current || current.acknowledgedAt || current.reminderMessageId
          || !current.reminderClaimedAt) return null
        const dmKey = [payload.organizationId, channel.teamId,
          ...[payload.senderUserId, recipientUserId].sort()].join(':')
        const dm = await tx.channel.upsert({
          where: { organizationId_teamId_dmKey: {
            organizationId: payload.organizationId, teamId: channel.teamId, dmKey,
          } },
          create: { dmKey, label: 'Direct Message', type: 'dm', visibility: 'private',
            organizationId: payload.organizationId, teamId: channel.teamId,
            projectId: channel.projectId,
            members: { create: [payload.senderUserId, recipientUserId].map((userId) => ({ userId })) },
          },
          update: {},
          select: { id: true },
        })
        await tx.channelMember.createMany({
          data: [payload.senderUserId, recipientUserId].map((userId) => ({
            channelId: dm.id, userId,
          })), skipDuplicates: true,
        })
        const threadId = await ensureDefaultThread(tx, dm.id)
        const url = `/channels/${channel.id}/threads/${message.threadId}/replies/${message.id}`
        const content = `[Go take a look at this](${url})`
        const dmMessage = await tx.message.create({
          data: { threadId, role: 'user', userId: payload.senderUserId, content },
          select: { id: true },
        })
        await tx.announcementDelivery.update({
          where: { id: receipt.id },
          data: { reminderMessageId: dmMessage.id, reminderError: null },
        })
        await enqueueQueueJob(tx, {
          topic: 'push.dispatch', idempotencyKey: `push:${dmMessage.id}`,
          payload: { messageId: dmMessage.id, authorUserId: payload.senderUserId,
            recipientUserIds: [recipientUserId], channelId: dm.id, threadId,
            organizationId: payload.organizationId, contentSnippet: notificationPreview(content, 140),
            mentionUserIds: [],
          },
        })
        return { channelId: dm.id, threadId, messageId: dmMessage.id, content }
      })
      if (sent && deps.realtimeTransport) {
        try {
          await publishMessageEnvelope(deps.realtimeTransport,
            [{ kind: 'channel', channelId: parseChannelId(sent.channelId) }],
            { channelId: sent.channelId, threadId: sent.threadId,
              message: { id: sent.messageId, content: sent.content,
                role: 'user', userId: payload.senderUserId },
            }, { idempotencyKey: `announcement-reminder:${sent.messageId}` },
          )
        } catch { /* persisted message and push outbox remain authoritative */ }
      }
    } catch (error) {
      await prisma.announcementDelivery.updateMany({
        where: { id: receipt.id, reminderMessageId: null },
        data: { reminderError: 'Reminder delivery failed' },
      })
      throw error
    }
  }
}
