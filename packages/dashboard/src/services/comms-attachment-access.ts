import type { PrismaClient } from '@prisma/client'
import { commsEndpointAudienceWhere } from '@nessie/runtime'
import { isLiveCommsTeamMember } from '@nessie/team-admin'

/**
 * A Clients message's file — one a customer sent, or one a person replied
 * with — is readable by exactly whoever may read its conversation: every
 * channel the conversation is on belongs to the reader's selected team, and
 * the reader is a live member of that team (the question the Inbox asks,
 * `isLiveCommsTeamMember`). Its uploader gets no shortcut once it is sent:
 * the file is the conversation's.
 */
export const canAccessCommsMessageAttachment = async (
  prisma: PrismaClient,
  input: {
    commsMessageId: string
    organizationId: string
    teamId: string
    userId: string
    uoaTeamRoles?: Record<string, string> | undefined
  },
): Promise<boolean> => {
  const message = await prisma.commsMessage.findFirst({
    where: {
      id: input.commsMessageId,
      conversation: {
        organizationId: input.organizationId,
        streams: { every: { stream: { endpoint: commsEndpointAudienceWhere(input.userId) } } },
      },
    },
    select: { conversation: { select: { streams: {
      select: { stream: { select: { endpoint: { select: { organizationId: true, teamId: true } } } } },
    } } } },
  })
  const streams = message?.conversation.streams ?? []
  if (streams.length === 0 || streams.some(({ stream: { endpoint } }) =>
    endpoint.teamId !== input.teamId || endpoint.organizationId !== input.organizationId)) {
    return false
  }
  return isLiveCommsTeamMember(prisma, input)
}
