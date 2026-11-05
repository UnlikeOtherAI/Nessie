import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput, FileService, UoaAssuranceResolver } from '@nessie/runtime'
import { CLIENTS_AGENT_REPLY_CAPS, type AuthorizedActionContext } from '@nessie/schemas'
import {
  CommsMailboxReplyError,
  SmsDomainError,
  outreachEmailCompliance,
  resolveCommsSmsRuntime,
  sendCommsSmsReply,
  smsAgentPrepaidAuthority,
  smsReplyDependencies,
  startCommsEmailConversation,
  startCommsSmsConversation,
  type CommsReplyAuthor,
  type CommsSmsRuntime,
  type ConnectedMailDeps,
  type SmsPrepaidAuthority,
} from '@nessie/team-admin'
import { personSmsPrepaidAuthority } from '@nessie/team-admin/uoa-billing'

import type { OutreachEpoch } from './authority.js'

/**
 * One recipient's message through the channel's own start-conversation
 * sender (docs/standards/outreach.md → "Delivery"): the same claim, fences,
 * limits, prepaid hold and provider call as any first message to a customer,
 * under the batch's send key as its idempotency key. Nothing here retries;
 * the caller settles the row from what the sender answered and from the
 * message the key left behind.
 */

export type OutreachChannelMessage = {
  batch: { channel: string; endpointId: string; id: string; organizationId: string; proposedByAgentId: string | null
    purpose: string; teamId: string }
  epoch: OutreachEpoch
  /** The presser's re-admitted authority: what a person's own text is paid with. */
  actorContext?: AuthorizedActionContext
  recipient: { id: string; language: string }
  to: string
  sendKey: string
  subject: string | null
  body: string
  /** The presser's standing, asked again by the sender under its own locks. */
  authorize: () => Promise<boolean>
}

export type OutreachChannelAnswer =
  | { kind: 'sent' }
  /** The sender threw; its code. What it means is read from the message under the key. */
  | { kind: 'refused'; code: string }
  /** The number already has a conversation that is somebody else's to write in. Nothing was sent. */
  | { kind: 'held' }

export type OutreachChannelSend = (message: OutreachChannelMessage) => Promise<OutreachChannelAnswer>

/**
 * A person's text is paid from the team's prepaid credits on their own UOA
 * standing, re-checked online for the epoch their Send captured. Null when
 * the deployment has no SMS runtime key.
 */
export type OutreachPersonSmsPrepaid = (input: { actor: AuthorizedActionContext; runtime: CommsSmsRuntime
  teamId: string }) => Promise<SmsPrepaidAuthority | null>

/** The public addresses an email's way out is built on, and the secret its token is signed with. */
export type OutreachPublicLinks = () => { origins: { admin: string; api: string }; secret: string }

export type OutreachChannelSendDeps = {
  prisma: PrismaClient
  encryptionSecret: EncryptionKeyRingInput
  /** Signs email thread tokens; the API verifies them with the same secret. */
  threadTokenSecret: string | null
  files?: Pick<FileService, 'openStream'>
  sendMailbox?: ConnectedMailDeps['sendMailbox']
  assuranceResolver?: UoaAssuranceResolver
  /** Replaced in tests; by default the one UOA billing boundary the API's own texts use. */
  personSmsPrepaid?: OutreachPersonSmsPrepaid
  /** Absent, a marketing email is not sent: it would go without its way out. */
  publicLinks?: OutreachPublicLinks
  smsRuntime?: CommsSmsRuntime | null
}

const refusalCode = (error: unknown): string | null =>
  error instanceof SmsDomainError || error instanceof CommsMailboxReplyError ? error.code : null

/**
 * Who the text is from. A batch an agent proposed goes out as that agent, on
 * its own standing grant on the channel; a person's own batch as them.
 */
const smsAuthor = (message: OutreachChannelMessage): CommsReplyAuthor =>
  message.batch.proposedByAgentId ? { agentId: message.batch.proposedByAgentId, kind: 'agent' }
    : { kind: 'person', userId: message.epoch.userId }

/** The conversation a number already has is the author's to write in only as any reply's would be. */
const mayWriteIn = (author: CommsReplyAuthor,
  conversation: { assignedUserId: string | null; automationPausedAt: Date | null }): boolean =>
  author.kind === 'person' ? conversation.assignedUserId === author.userId
    : !conversation.assignedUserId && !conversation.automationPausedAt

const sendSms = async (deps: OutreachChannelSendDeps, message: OutreachChannelMessage):
Promise<OutreachChannelAnswer> => {
  const runtime = deps.smsRuntime !== undefined ? deps.smsRuntime
    : resolveCommsSmsRuntime({ prisma: deps.prisma, env: process.env, warn: () => undefined })
  if (!runtime) return { code: 'REPLY_UNAVAILABLE', kind: 'refused' }
  const author = smsAuthor(message)
  if (author.kind === 'person' && !message.actorContext) {
    return { code: 'PREPAID_AUTHORIZATION_REQUIRED', kind: 'refused' }
  }
  const personPrepaid = deps.personSmsPrepaid ?? ((input) => personSmsPrepaidAuthority(deps.prisma, {
    actor: input.actor, assuranceResolver: deps.assuranceResolver, provider: input.runtime.provider,
    teamId: input.teamId }))
  const prepaid = author.kind === 'agent'
    ? await smsAgentPrepaidAuthority(deps.prisma, { agentId: author.agentId, endpointId: message.batch.endpointId,
      organizationId: message.batch.organizationId, provider: runtime.provider })
    : await personPrepaid({ actor: message.actorContext!, runtime, teamId: message.batch.teamId })
  if (!prepaid) return { code: 'PREPAID_UNAVAILABLE', kind: 'refused' }
  const send = {
    author, authorize: message.authorize, body: message.body, idempotencyKey: message.sendKey,
    limits: { perDay: CLIENTS_AGENT_REPLY_CAPS.perConversationPerDay,
      perHour: CLIENTS_AGENT_REPLY_CAPS.perConversationPerHour },
    organizationId: message.batch.organizationId, prepaid,
  }
  const replyDeps = smsReplyDependencies(runtime, send)
  const started = await startCommsSmsConversation(deps.prisma, { ...send, endpointId: message.batch.endpointId,
    to: message.to }, replyDeps)
  if (!started.existing) return { kind: 'sent' }
  // The number already has a conversation on the channel: the message goes there, as a reply would.
  const conversation = await deps.prisma.commsConversation.findUnique({ where: { id: started.conversationId },
    select: { assignedUserId: true, automationPausedAt: true, revision: true, sendFenceRevision: true } })
  if (!conversation || !mayWriteIn(author, conversation)) return { kind: 'held' }
  await sendCommsSmsReply(deps.prisma, { ...send, conversationId: started.conversationId,
    expectedRevision: conversation.revision, expectedSendFenceRevision: conversation.sendFenceRevision,
    inReplyToMessageId: null, streamId: started.streamId }, replyDeps)
  return { kind: 'sent' }
}

/** An email batch is always a person's: the presser's, through the team's mailbox, as their own first email. */
const sendEmail = async (deps: OutreachChannelSendDeps, message: OutreachChannelMessage):
Promise<OutreachChannelAnswer> => {
  if (!deps.threadTokenSecret) return { code: 'REPLY_UNAVAILABLE', kind: 'refused' }
  // A marketing email ends with the newsletter's footer and carries its one-click unsubscribe; a service one neither.
  const marketing = message.batch.purpose === 'marketing'
  if (marketing && !deps.publicLinks) return { code: 'REPLY_UNAVAILABLE', kind: 'refused' }
  const compliance = marketing && deps.publicLinks
    ? await outreachEmailCompliance(deps.prisma, { ...deps.publicLinks(), batch: message.batch,
      recipient: message.recipient })
    : null
  await startCommsEmailConversation(deps.prisma, {
    author: { kind: 'person', userId: message.epoch.userId }, authorize: message.authorize,
    body: compliance ? `${message.body}\n\n${compliance.footer}` : message.body,
    endpointId: message.batch.endpointId, idempotencyKey: message.sendKey,
    ...(compliance ? { listUnsubscribe: compliance.listUnsubscribe } : {}),
    organizationId: message.batch.organizationId, subject: message.subject ?? '', teamId: message.batch.teamId,
    to: message.to,
  }, { encryptionSecret: deps.encryptionSecret, files: deps.files, sendMailbox: deps.sendMailbox,
    threadTokenSecret: deps.threadTokenSecret })
  return { kind: 'sent' }
}

export const createOutreachChannelSend = (deps: OutreachChannelSendDeps): OutreachChannelSend => async (message) => {
  try {
    if (message.batch.channel === 'sms') return await sendSms(deps, message)
    if (message.batch.channel === 'email') return await sendEmail(deps, message)
    // WhatsApp has no sender on this deployment yet: its rows wait, and nothing is sent as free text.
    return { code: 'REPLY_UNAVAILABLE', kind: 'refused' }
  } catch (error) {
    const code = refusalCode(error)
    if (code) return { code, kind: 'refused' }
    // Anything else — a database or network fault — is read from the message the key left behind.
    return { code: 'SENDER_FAULT', kind: 'refused' }
  }
}
