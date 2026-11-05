import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { SmsDomainError, startCommsSmsConversation, sendCommsSmsReply, smsReplyDependencies } from '@nessie/team-admin'
import type { CommsSmsRuntime, CommsSmsReplyInput, SmsPrepaidAuthority } from '@nessie/team-admin'
import { personSmsPrepaidAuthority } from '@nessie/team-admin/uoa-billing'
import { maySendFromCommsEndpoint } from './channel-sender.js'

/** Why a person's SMS send is refused, as the route answers it. */
export class CommsSmsSendFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

/**
 * A person's text is paid from the team's prepaid credits: UOA's machine runtime holds and settles it, and the
 * person's own billing session reserves it, for the channel's team only.
 */
export const humanSmsPrepaid = async (
  prisma: PrismaClient, sms: CommsSmsRuntime, actor: AuthorizedActionContext, teamId: string,
    assuranceResolver?: UoaAssuranceResolver,
): Promise<SmsPrepaidAuthority> => {
  const prepaid = await personSmsPrepaidAuthority(prisma, { actor, assuranceResolver, provider: sms.provider,
    teamId })
  if (!prepaid) throw new CommsSmsSendFailure(503, 'PREPAID_UNAVAILABLE', 'SMS payment authority unavailable')
  return prepaid
}

/**
 * A person texts a customer first from the selected team's SMS channel. The conversation it opens is theirs;
 * a number that already has one on the channel answers with that conversation and sends nothing.
 */
export const startHumanSmsConversation = async (
  deps: { uoaIdentityDirectory?: UoaIdentityDirectory; prisma: PrismaClient; sms: CommsSmsRuntime | null;
    assuranceResolver?: UoaAssuranceResolver; authorizeSend?: () => Promise<boolean>;
    /** A reviewed Outbox message may continue a conversation already held by this same person. */
    continueExisting?: boolean;
    /** Server-owned transport seam; production uses the canonical UOA person authority. */
    prepaidAuthority?: typeof humanSmsPrepaid },
  actor: AuthorizedActionContext,
  input: { endpointId: string; to: string; body: string; idempotencyKey: string },
) => {
  const { prisma, sms } = deps
  const endpoint = await prisma.commsEndpoint.findFirst({ where: { id: input.endpointId,
    organizationId: actor.tenant.organizationId, provider: 'sms' }, select: { id: true, teamId: true } })
  if (!endpoint || !sms) throw new CommsSmsSendFailure(404, 'NOT_FOUND', 'SMS channel not found')
  if (actor.tenant.teamId !== endpoint.teamId) {
    throw new CommsSmsSendFailure(409, 'PREPAID_SCOPE_CHANGED', 'Select the team assigned to this phone number')
  }
  if (!await maySendFromCommsEndpoint(prisma, actor, endpoint, deps.uoaIdentityDirectory)) {
    throw new CommsSmsSendFailure(403, 'FORBIDDEN', 'You cannot send from this channel')
  }
  const sendInput: Omit<CommsSmsReplyInput, 'conversationId' | 'streamId' | 'inReplyToMessageId'
    | 'expectedRevision' | 'expectedSendFenceRevision'> = {
    organizationId: actor.tenant.organizationId, idempotencyKey: input.idempotencyKey, body: input.body,
    author: { kind: 'person', userId: actor.actor.actorId },
    authorize: async () => await maySendFromCommsEndpoint(prisma, actor, endpoint, deps.uoaIdentityDirectory)
      && (!deps.authorizeSend || await deps.authorizeSend()),
    prepaid: await (deps.prepaidAuthority ?? humanSmsPrepaid)(
      prisma, sms, actor, endpoint.teamId, deps.assuranceResolver),
  }
  try {
    const replyDeps = smsReplyDependencies(sms, sendInput)
    const opened = await startCommsSmsConversation(prisma,
      { ...sendInput, endpointId: endpoint.id, to: input.to }, replyDeps)
    if (!opened.existing || !deps.continueExisting) return opened
    const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: opened.conversationId } })
    if (conversation.assignedUserId !== actor.actor.actorId) {
      throw new CommsSmsSendFailure(409, 'CONVERSATION_HELD', 'Open the existing Inbox conversation before sending.')
    }
    const sent = await sendCommsSmsReply(prisma, { ...sendInput, conversationId: conversation.id,
      streamId: opened.streamId, inReplyToMessageId: null, expectedRevision: conversation.revision,
      expectedSendFenceRevision: conversation.sendFenceRevision }, replyDeps)
    return { ...opened, ...sent, existing: false }
  } catch (error) {
    if (error instanceof SmsDomainError) throw new CommsSmsSendFailure(error.status, error.code, error.message)
    throw error
  }
}
