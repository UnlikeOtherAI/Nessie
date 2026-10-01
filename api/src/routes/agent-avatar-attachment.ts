import { sendApiError } from '../lib/api.js'
import { canAccessAttachment, isRelinkableAttachment } from '../services/attachments.js'
import type { RouteDeps } from './types.js'

export const validateAgentAvatarAttachment = async (input: {
  actorContext: NonNullable<ReturnType<RouteDeps['requireActorContext']>>
  attachmentId: string
  deps: Pick<RouteDeps, 'prisma'>
  reply: Parameters<typeof sendApiError>[0]
}): Promise<boolean> => {
  const attachment = await input.deps.prisma.attachment.findUnique({
    where: { id: input.attachmentId },
  })
  if (
    !attachment
    || !isRelinkableAttachment(attachment)
    || !(await canAccessAttachment(input.deps.prisma, attachment, {
      organizationId: input.actorContext.tenant.organizationId,
      userId: input.actorContext.actor.actorId,
    }))
  ) {
    sendApiError(input.reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
    return false
  }
  if (attachment.kind !== 'image') {
    sendApiError(input.reply, 400, 'INVALID_AVATAR', 'Avatar must be an image')
    return false
  }
  return true
}
