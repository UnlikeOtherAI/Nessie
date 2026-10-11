import type { PrismaClient } from '@prisma/client'
import type { MetaGraphClient } from '@nessie/comms-meta'
import type { FileService } from '@nessie/runtime'
import { CommsReplyInputSchema } from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  claimCommsReply,
  commsReplySentFiles,
  CommsReplyAttachmentsError,
  CommsMetaReplyError,
  ConnectedMailError,
  recoverCommsReply,
  sendCommsMetaReply,
  sendConnectedMailboxMail,
  settleCommsReply,
  sendCommsSmsReply, smsReplyDependencies, SmsDomainError,
} from '@nessie/team-admin'
import type { CommsReplyFile, ConnectedMailDeps } from '@nessie/team-admin'
import type { CommsSmsRuntime, CommsSmsReplyInput } from '@nessie/team-admin'
import { z } from 'zod'
import { createUoaSmsRuntime, smsDestinationCountry } from '@nessie/team-admin'
import { createUoaBillingClient, UoaBillingError } from '../uoa-billing-client.js'
import { createUoaSmsBilling } from '../uoa-sms-billing.js'

import {
  eligibleCommsAssignees,
  loadCommsConversationAccess,
} from './access.js'
import { CommsReplyFilesError, loadCommsReplyFiles } from './reply-files.js'

type ReplyInput = z.infer<typeof CommsReplyInputSchema>
type ReplyDeps = {
  prisma: PrismaClient
  encryptionSecret: ConnectedMailDeps['encryptionSecret']
  threadTokenSecret: string
  /** The deployment's Meta client; null when Facebook and Instagram are not configured. */
  meta: { client: MetaGraphClient; humanAgentTag: boolean } | null
  sms?: CommsSmsRuntime | null
  /** Reads the files a person attached, through the one FileService. */
  fileService: FileService
}

export class CommsReplyFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** The customer message a reply answers, which must be the stream's latest. */
const findReplyTarget = async (
  prisma: PrismaClient,
  conversationId: string,
  input: ReplyInput,
) => {
  const replyingTo = await prisma.commsMessage.findFirst({
    where: {
      id: input.inReplyToMessageId,
      conversationId: conversationId,
      streamId: input.streamId,
      kind: 'inbound',
    },
  })
  if (!replyingTo) {
    throw new CommsReplyFailure(409, 'REPLY_CONTEXT_CHANGED', 'Choose a current customer message')
  }
  return replyingTo
}

const requireLatestInbound = async (
  prisma: PrismaClient,
  conversationId: string,
  input: ReplyInput,
  replyingToId: string,
): Promise<void> => {
  const latestInbound = await prisma.commsMessage.findFirst({
    where: { conversationId: conversationId, streamId: input.streamId, kind: 'inbound' },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  })
  if (latestInbound?.id !== replyingToId) {
    throw new CommsReplyFailure(409, 'REPLY_CONTEXT_CHANGED', 'Reply to the latest customer message')
  }
}

/** Asked again immediately before the provider call: the person may still reply here. */
export const authorizeReplier = (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  conversationId: string,
  teamId: string,
) => async (): Promise<boolean> => {
  const current = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!current?.permissions.canReply) return false
  const members = await eligibleCommsAssignees(prisma, actor, [teamId])
  return members.some((user) => user.id === actor.actor.actorId)
}

const sendMetaReply = async (
  deps: ReplyDeps,
  actor: AuthorizedActionContext,
  target: { conversationId: string; endpointTeamId: string; input: ReplyInput; files: CommsReplyFile[] },
) => {
  const { prisma } = deps
  const { conversationId, input } = target
  const replyingTo = await findReplyTarget(prisma, conversationId, input)
  await requireLatestInbound(prisma, conversationId, input, replyingTo.id)
  if (!deps.meta) {
    throw new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'Facebook and Instagram are not set up on this server')
  }
  try {
    return await sendCommsMetaReply(prisma, {
      organizationId: actor.tenant.organizationId,
      conversationId,
      streamId: input.streamId,
      idempotencyKey: input.idempotencyKey,
      body: input.body,
      expectedRevision: input.expectedRevision,
      expectedSendFenceRevision: input.expectedSendFenceRevision,
      inReplyToMessageId: input.inReplyToMessageId,
      author: { kind: 'person', userId: actor.actor.actorId },
      authorize: authorizeReplier(prisma, actor, conversationId, target.endpointTeamId),
      files: target.files,
    }, {
      encryptionSecret: deps.encryptionSecret,
      client: deps.meta.client,
      humanAgentTag: deps.meta.humanAgentTag,
    })
  } catch (error) {
    if (error instanceof CommsMetaReplyError) {
      throw new CommsReplyFailure(error.status, error.code, error.message)
    }
    throw error
  }
}

const filesUnavailable = () =>
  new CommsReplyFailure(409, 'ATTACHMENTS_UNAVAILABLE', 'A file is no longer available to send; attach it again')

/** The person's attached uploads, read for the provider; a missing or oversized one refuses the reply. */
const loadFiles = async (deps: ReplyDeps, actor: AuthorizedActionContext, input: ReplyInput) => {
  try {
    return await loadCommsReplyFiles(deps, actor, input.attachmentIds)
  } catch (error) {
    if (!(error instanceof CommsReplyFilesError)) throw error
    if (error.code === 'ATTACHMENTS_TOO_LARGE') {
      throw new CommsReplyFailure(413, 'ATTACHMENTS_TOO_LARGE', 'The files are larger than one reply can carry')
    }
    throw filesUnavailable()
  }
}

export const sendHumanCommsReply = async (
  deps: ReplyDeps,
  actor: AuthorizedActionContext,
  conversationId: string,
  input: ReplyInput,
) => {
  const { prisma } = deps

  const previous = await prisma.commsMessage.findUnique({
    where: { clientRequestId: input.idempotencyKey },
  })
  if (previous) {
    if (previous.conversationId !== conversationId || previous.streamId !== input.streamId
      || previous.body !== input.body || !commsReplySentFiles(previous.attachmentSummary, input.attachmentIds)) {
      throw new CommsReplyFailure(409, 'SEND_KEY_REUSED', 'This send request changed')
    }
    const access = await loadCommsConversationAccess(prisma, actor, conversationId)
    if (!access) throw new CommsReplyFailure(404, 'NOT_FOUND', 'Conversation not found')
    const recovered = await recoverCommsReply(prisma, input.idempotencyKey)
    return {
      messageId: previous.id,
      deliveryState: recovered ?? previous.deliveryState,
    }
  }

  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access?.permissions.canReply) {
    throw new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'This endpoint cannot send a reply')
  }
  const link = access.conversation.streams.find((item) => item.streamId === input.streamId)
  const endpoint = link?.stream.endpoint
  // An SMS goes out as words: MMS sending needs a public link to the file, which Nessie does not mint.
  if (endpoint?.provider === 'sms' && input.attachmentIds.length > 0) {
    throw new CommsReplyFailure(422, 'ATTACHMENTS_UNSUPPORTED', 'This channel sends words only')
  }
  const files = await loadFiles(deps, actor, input)
  if (link && endpoint && (endpoint.provider === 'facebook' || endpoint.provider === 'instagram')) {
    return sendMetaReply(deps, actor, { conversationId, endpointTeamId: endpoint.teamId, input, files })
  }
  if (link && endpoint?.provider === 'sms') {
    if (actor.tenant.teamId !== endpoint.teamId) {
      throw new CommsReplyFailure(409, 'PREPAID_SCOPE_CHANGED', 'Select the team assigned to this phone number')
    }
    if (!deps.sms) throw new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'SMS is not configured on this server')
    const target = await findReplyTarget(prisma, conversationId, input)
    await requireLatestInbound(prisma, conversationId, input, target.id)
    const smsInput: CommsSmsReplyInput = { ...input, organizationId: actor.tenant.organizationId, conversationId,
      author: { kind: 'person', userId: actor.actor.actorId },
      authorize: authorizeReplier(prisma, actor, conversationId, endpoint.teamId) }
    const machine = createUoaSmsRuntime()
    if (!machine) throw new CommsReplyFailure(503, 'PREPAID_UNAVAILABLE', 'SMS payment authority unavailable')
    const billing = createUoaSmsBilling(await createUoaBillingClient(prisma, actor), actor.tenant.organizationId)
    smsInput.prepaid = { ...machine, reserve: async (binding) => {
      if (binding.teamId !== endpoint.teamId) throw new SmsDomainError('PREPAID_SCOPE_CHANGED')
      const country = await smsDestinationCountry(deps.sms!.provider, binding.to)
      try { await billing.reserve(binding, country) } catch (error) {
        if (error instanceof UoaBillingError && error.code === 'BILLING_SMS_INSUFFICIENT_CREDITS') {
          throw new SmsDomainError(error.code, 402)
        }
        throw error
      }
    } }
    try { return await sendCommsSmsReply(prisma, smsInput, smsReplyDependencies(deps.sms, smsInput)) }
    catch (error) {
      if (error instanceof SmsDomainError) throw new CommsReplyFailure(error.status, error.code, error.message)
      throw error
    }
  }
  if (!link || !endpoint || endpoint.provider !== 'email'
    || endpoint.status !== 'active'
    || endpoint.mailboxConnection?.status !== 'active'
    || !endpoint.mailboxConnectionId || endpoint.grants.length === 0) {
    throw new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'This stream has no email sender')
  }
  const replyingTo = await findReplyTarget(prisma, conversationId, input)
  if (!replyingTo.rfcMessageId) {
    throw new CommsReplyFailure(409, 'EMAIL_THREADING_UNAVAILABLE', 'The source message has no reply reference')
  }
  await requireLatestInbound(prisma, conversationId, input, replyingTo.id)
  const claimed = await claimCommsReply(prisma, {
    organizationId: actor.tenant.organizationId,
    conversationId,
    streamId: input.streamId,
    endpointId: endpoint.id,
    inReplyToMessageId: input.inReplyToMessageId,
    idempotencyKey: input.idempotencyKey,
    body: input.body,
    expectedRevision: input.expectedRevision,
    expectedSendFenceRevision: input.expectedSendFenceRevision,
    author: { kind: 'person', userId: actor.actor.actorId },
    attachments: files.map((file) => ({ id: file.id, mime: file.mime })),
  }).catch((error: unknown) => {
    if (error instanceof CommsReplyAttachmentsError) throw filesUnavailable()
    throw error
  }) === 'claimed'
  if (!claimed) {
    throw new CommsReplyFailure(409, 'CONVERSATION_CHANGED', 'A new message or send changed this conversation')
  }

  let result
  try {
    result = await sendConnectedMailboxMail(
      prisma,
      { organizationId: actor.tenant.organizationId, teamId: endpoint.teamId, userId: actor.actor.actorId },
      endpoint.mailboxConnectionId,
      {
        idempotencyKey: input.idempotencyKey,
        to: [link.stream.customerAddress],
        subject: link.stream.subject || access.conversation.topic,
        body: input.body,
        ...(replyingTo.rfcMessageId ? { inReplyTo: replyingTo.rfcMessageId } : {}),
      },
      {
        encryptionSecret: deps.encryptionSecret,
        threadTokenSecret: deps.threadTokenSecret,
      },
      {
        conversationId: conversationId,
        streamId: input.streamId,
        sendFenceRevision: input.expectedSendFenceRevision,
        authorizeCurrentActor: authorizeReplier(prisma, actor, conversationId, endpoint.teamId),
      },
      files.map((file) => ({ filename: file.filename, contentType: file.mime, content: Buffer.from(file.bytes) })),
    )
  } catch (error) {
    const action = error instanceof ConnectedMailError && error.actionId
      ? await prisma.mailboxSendAction.findUnique({
        where: { id: error.actionId },
        select: { id: true, messageId: true, state: true },
      })
      : await prisma.mailboxSendAction.findUnique({
        where: { connectionId_clientRequestId: {
          connectionId: endpoint.mailboxConnectionId,
          clientRequestId: input.idempotencyKey,
        } },
        select: { id: true, messageId: true, state: true },
      })
    const uncertain = action?.state === 'delivery_unknown'
      || action?.state === 'dispatching'
      || (error instanceof ConnectedMailError && error.code === 'DELIVERY_UNKNOWN')
    await prisma.$transaction((tx) => settleCommsReply(tx, {
      clientRequestId: input.idempotencyKey,
      deliveryState: uncertain ? 'delivery_unknown' : 'failed',
      sendActionId: action?.id ?? null,
      rfcMessageId: action?.messageId ?? null,
    }))
    const code = error instanceof ConnectedMailError ? error.code
      : uncertain ? 'DELIVERY_UNKNOWN' : 'PROVIDER_FAILED'
    throw new CommsReplyFailure(
      uncertain ? 409 : 422, code,
      uncertain ? 'Delivery is uncertain; check the message before sending again'
        : 'The reply could not be sent',
    )
  }

  await prisma.$transaction((tx) => settleCommsReply(tx, {
    clientRequestId: input.idempotencyKey,
    deliveryState: result.status === 'sent' ? 'sent' : 'dispatching',
    sendActionId: result.actionId,
    providerMessageId: result.messageId,
    rfcMessageId: result.messageId,
  }))
  const message = await prisma.commsMessage.findUniqueOrThrow({
    where: { clientRequestId: input.idempotencyKey },
    select: { id: true, deliveryState: true },
  })
  return { messageId: message.id, deliveryState: message.deliveryState }
}
