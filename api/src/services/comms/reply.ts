import { emailPictureAuthorityForPerson } from '@nessie/dashboard'
import { emailBodyMediaReplayKey } from '@nessie/team-admin/email-body-media'
import { createApiEmailDocumentLinks, prepareActorEmailMedia, type EmailMediaPerson } from '../email-media.js'
import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'
import type { PrismaClient } from '@prisma/client'
import type { MetaGraphClient } from '@nessie/comms-meta'
import type { FileService, UoaAssuranceResolver } from '@nessie/runtime'
import { CommsReplyInputSchema } from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  AppleReplyError, sendAppleBusinessReply,
  commsReplySentFiles,
  isStoredBodyOf,
  CommsMetaReplyError,
  recoverCommsReply,
  sendCommsMetaReply,
  sendCommsMailboxReply,
  CommsMailboxReplyError, isPrivateOutboxBinding, privateOutboxSource, sharedMailboxIsActive,
  sendCommsSmsReply, smsReplyDependencies, SmsDomainError,
  CommsWebReplyError,
  sendCommsWebReply, signaturePersonName,
  type CommsWebReplyErrorCode,
} from '@nessie/team-admin'
import type { CommsReplyFile, ConnectedMailDeps, LivePersonDisplayResolver } from '@nessie/team-admin'
import type { CommsSmsRuntime, CommsSmsReplyInput } from '@nessie/team-admin'
import { z } from 'zod'
import { CommsSmsSendFailure, humanSmsPrepaid } from './sms-send.js'

import {
  eligibleCommsAssignees,
  loadCommsConversationAccess,
} from './access.js'
import { CommsReplyFilesError, loadCommsReplyFiles } from './reply-files.js'
import { NessieSupportReplyRefused, sendNessieSupportReply, type NessieSupportRealtime } from './nessie-support-reply.js'

type ReplyInput = z.infer<typeof CommsReplyInputSchema>
type ReplyDeps = {
  uoaIdentityDirectory?: UoaIdentityDirectory
  humanAuthority?: import('@nessie/runtime').HumanAuthorityAdmission
  /** Reads the live name an email signature shows. */
  personDisplays?: LivePersonDisplayResolver
  assuranceResolver?: UoaAssuranceResolver
  prisma: PrismaClient
  encryptionSecret: ConnectedMailDeps['encryptionSecret']
  threadTokenSecret: string
  /** The deployment's Meta client; null when Facebook and Instagram are not configured. */
  meta: { client: MetaGraphClient; humanAgentTag: boolean } | null
  sms?: CommsSmsRuntime | null
  /** Reads the files a person attached, through the one FileService. */
  fileService: FileService
  publicAssetUrl?: string | null
  /** Announces a Nessie Support answer in the reporter's direct message. */
  realtime?: NessieSupportRealtime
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
  directory?: UoaIdentityDirectory,
) => async (): Promise<boolean> => {
  const current = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!current?.permissions.canReply) return false
  const members = await eligibleCommsAssignees(prisma, actor, [teamId], directory)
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
      sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.assuranceResolver },
      organizationId: actor.tenant.organizationId,
      conversationId,
      streamId: input.streamId,
      idempotencyKey: input.idempotencyKey,
      body: input.body,
      expectedRevision: input.expectedRevision,
      expectedSendFenceRevision: input.expectedSendFenceRevision,
      inReplyToMessageId: input.inReplyToMessageId,
      author: { kind: 'person', userId: actor.actor.actorId },
      authorize: authorizeReplier(prisma, actor, conversationId, target.endpointTeamId, deps.uoaIdentityDirectory),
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

/** A website chat refusal as the HTTP answer its Meta and SMS siblings give the same refusal. */
const WEB_REFUSALS: Readonly<Record<CommsWebReplyErrorCode, { status: number; message: string }>> = {
  SEND_KEY_REUSED: { status: 409, message: 'This send request changed' },
  REPLY_UNAVAILABLE: { status: 409, message: 'This channel cannot send this reply now' },
  MESSAGE_TOO_LONG: { status: 422, message: "The reply is longer than this channel's limit" },
  CONVERSATION_CHANGED: { status: 409, message: 'A new message or send changed this conversation' },
  REPLY_LIMIT_REACHED: { status: 409, message: 'The agent has reached its reply limit for this conversation' },
  AUTO_REPLIES_PAUSED: { status: 409, message: "The website chat's automatic replies are paused" },
}

/** A person's reply to a website visitor: there is no provider, so the send settles in the store. */
const sendWebReply = async (
  deps: ReplyDeps,
  actor: AuthorizedActionContext,
  target: { conversationId: string; endpointTeamId: string; input: ReplyInput },
) => {
  const { prisma } = deps
  const { conversationId, input } = target
  const replyingTo = await findReplyTarget(prisma, conversationId, input)
  await requireLatestInbound(prisma, conversationId, input, replyingTo.id)
  try {
    return await sendCommsWebReply(prisma, {
      organizationId: actor.tenant.organizationId,
      conversationId,
      streamId: input.streamId,
      idempotencyKey: input.idempotencyKey,
      body: input.body,
      expectedRevision: input.expectedRevision,
      expectedSendFenceRevision: input.expectedSendFenceRevision,
      inReplyToMessageId: input.inReplyToMessageId,
      author: { kind: 'person', userId: actor.actor.actorId },
      authorize: authorizeReplier(prisma, actor, conversationId, target.endpointTeamId, deps.uoaIdentityDirectory),
    })
  } catch (error) {
    if (error instanceof CommsWebReplyError) {
      const refusal = WEB_REFUSALS[error.code]
      throw new CommsReplyFailure(refusal.status, error.code, refusal.message)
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

/**
 * A translated send stores both sides after the provider admission has minted
 * the message row. Replays repair an interrupted post-send write, while an
 * already different pair makes idempotency reuse explicit.
 */
export const rememberTranslationSource = async <Result extends { messageId: string }>(
  prisma: PrismaClient,
  conversationId: string,
  input: ReplyInput,
  result: Result,
): Promise<Result> => {
  const source = input.translationSource
  if (!source) return result
  const written = await prisma.commsMessage.updateMany({
    where: {
      id: result.messageId,
      conversationId,
      body: input.body,
      OR: [
        {
          translationSourceBody: null,
          translationSourceLanguage: null,
          translationTargetLanguage: null,
        },
        {
          translationSourceBody: source.body,
          translationSourceLanguage: source.sourceLanguage,
          translationTargetLanguage: source.targetLanguage,
        },
      ],
    },
    data: {
      translationSourceBody: source.body,
      translationSourceLanguage: source.sourceLanguage,
      translationTargetLanguage: source.targetLanguage,
    },
  })
  if (written.count !== 1) {
    throw new CommsReplyFailure(409, 'SEND_KEY_REUSED', 'This send request changed')
  }
  return result
}

export const sendHumanCommsReply = async (
  deps: ReplyDeps,
  actor: AuthorizedActionContext,
  conversationId: string,
  input: ReplyInput,
  person?: EmailMediaPerson,
) => {
  const { prisma } = deps

  const previous = await prisma.commsMessage.findUnique({
    where: { clientRequestId: input.idempotencyKey },
  })
  if (previous) {
    if (previous.conversationId !== conversationId || previous.streamId !== input.streamId
      || !(previous.emailBodyMediaKey ? previous.authorUserId === actor.actor.actorId
        && previous.emailBodyMediaKey === emailBodyMediaReplayKey(input.body)
        : previous.body === input.body || (emailBodyMediaReplayKey(input.body)
          && isStoredBodyOf(previous.body, input.body, false)))
      || !commsReplySentFiles(previous.attachmentSummary, input.attachmentIds)) {
      throw new CommsReplyFailure(409, 'SEND_KEY_REUSED', 'This send request changed')
    }
    const access = await loadCommsConversationAccess(prisma, actor, conversationId)
    if (!access) throw new CommsReplyFailure(404, 'NOT_FOUND', 'Conversation not found')
    const recovered = await recoverCommsReply(prisma, input.idempotencyKey)
    return rememberTranslationSource(prisma, conversationId, input, {
      messageId: previous.id,
      deliveryState: recovered ?? previous.deliveryState,
    })
  }

  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access?.permissions.canReply) {
    throw new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'This endpoint cannot send a reply')
  }
  const link = access.conversation.streams.find((item) => item.streamId === input.streamId)
  const endpoint = link?.stream.endpoint
  // An SMS goes out as words: MMS sending needs a public link to the file, which Nessie does not mint.
  // A website visitor's widget shows words only.
  if ((endpoint?.provider === 'sms' || endpoint?.provider === 'web' || endpoint?.provider === 'nessie' || endpoint?.provider === 'apple_business' || endpoint?.provider === 'whatsapp') && input.attachmentIds.length > 0) {
    throw new CommsReplyFailure(422, 'ATTACHMENTS_UNSUPPORTED', 'This channel sends words only')
  }
  if (link && endpoint?.provider === 'apple_business') {
    const target = await findReplyTarget(prisma, conversationId, input)
    await requireLatestInbound(prisma, conversationId, input, target.id)
    try {
      const result = await sendAppleBusinessReply(prisma, { ...input, conversationId,
        organizationId: actor.tenant.organizationId,
        author: { kind: 'person', userId: actor.actor.actorId },
        authorize: authorizeReplier(prisma, actor, conversationId, endpoint.teamId, deps.uoaIdentityDirectory) })
      return rememberTranslationSource(prisma, conversationId, input, result)
    } catch (error) {
      if (error instanceof AppleReplyError) throw new CommsReplyFailure(409, error.code, error.message)
      throw error
    }
  }
  if (link && endpoint?.provider === 'web') {
    const result = await sendWebReply(deps, actor, { conversationId, endpointTeamId: endpoint.teamId, input })
    return rememberTranslationSource(prisma, conversationId, input, result)
  }
  if (link && endpoint?.provider === 'nessie') {
    const replyingTo = await findReplyTarget(prisma, conversationId, input)
    await requireLatestInbound(prisma, conversationId, input, replyingTo.id)
    try {
      const result = await sendNessieSupportReply({ prisma, realtime: deps.realtime }, actor, { conversationId, input,
        authorize: authorizeReplier(prisma, actor, conversationId, endpoint.teamId, deps.uoaIdentityDirectory) })
      return rememberTranslationSource(prisma, conversationId, input, result)
    } catch (error) {
      if (error instanceof NessieSupportReplyRefused) {
        throw new CommsReplyFailure(error.status, error.code, error.message)
      }
      throw error
    }
  }
  const files = await loadFiles(deps, actor, input)
  if (link && endpoint && (endpoint.provider === 'facebook' || endpoint.provider === 'instagram' || endpoint.provider === 'whatsapp')) {
    const result = await sendMetaReply(
      deps,
      actor,
      { conversationId, endpointTeamId: endpoint.teamId, input, files },
    )
    return rememberTranslationSource(prisma, conversationId, input, result)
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
      authorize: authorizeReplier(prisma, actor, conversationId, endpoint.teamId, deps.uoaIdentityDirectory) }
    try { smsInput.prepaid = await humanSmsPrepaid(prisma, deps.sms, actor, endpoint.teamId,
      deps.assuranceResolver) } catch (error) {
      if (error instanceof CommsSmsSendFailure) throw new CommsReplyFailure(error.status, error.code, error.message)
      throw error
    }
    try {
      const result = await sendCommsSmsReply(prisma, smsInput, smsReplyDependencies(deps.sms, smsInput))
      return rememberTranslationSource(prisma, conversationId, input, result)
    }
    catch (error) {
      if (error instanceof SmsDomainError) throw new CommsReplyFailure(error.status, error.code, error.message)
      throw error
    }
  }
  const isPrivateOutboxEmail = endpoint && isPrivateOutboxBinding(endpoint.externalAccountId)
  if (!link || !endpoint || endpoint.provider !== 'email'
    || endpoint.status !== 'active'
    || (isPrivateOutboxEmail
      ? endpoint.personalOwnerUserId !== actor.actor.actorId
        || !await privateOutboxSource(prisma, endpoint, actor.actor.actorId).catch(() => null)
      : !sharedMailboxIsActive(endpoint)
        || (!endpoint.mailboxConnectionId && !endpoint.gmailConnectionId)
        || (endpoint.audience !== 'team' && endpoint.grants.length === 0))) {
    throw new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'This stream has no email sender')
  }
  try {
    await prepareActorEmailMedia(deps, actor, input.body, person)
    const result = await sendCommsMailboxReply(prisma, {
      sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.assuranceResolver },
      ...input, organizationId: actor.tenant.organizationId, conversationId,
      author: { kind: 'person', userId: actor.actor.actorId },
      authorize: authorizeReplier(prisma, actor, conversationId, endpoint.teamId, deps.uoaIdentityDirectory), files,
    }, { encryptionSecret: deps.encryptionSecret, files: deps.fileService, threadTokenSecret: deps.threadTokenSecret,
      emailDocumentLinks: createApiEmailDocumentLinks(),
      emailMediaAuthority: emailPictureAuthorityForPerson(prisma, actor, endpoint.teamId),
      signaturePersonName: signaturePersonName(prisma, actor, deps.personDisplays) })
    return rememberTranslationSource(prisma, conversationId, input, result)
  } catch (error) {
    if (error instanceof CommsMailboxReplyError) throw new CommsReplyFailure(error.status, error.code, error.message)
    throw error
  }
}
