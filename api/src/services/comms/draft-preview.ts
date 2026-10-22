import type { PrismaClient } from '@prisma/client'
import { hashJsonValue, isJsonRecord, type FileService } from '@nessie/runtime'
import { EmailAttachmentIdsSchema, EmailDraftPreviewSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareCommsMailboxAgentAuthority, type CommsSourceAuthorityDeps,
  decodeClientsReplyToken, findAgentChannelRole,
  readCommsEmailCoverage } from '@nessie/team-admin'
import { z } from 'zod'
import { approvalVisibilityWhere } from '../approvals.js'
import { loadMailSendFiles } from '../mail-send-files.js'
import { loadCommsConversationAccess } from './access.js'

const FrozenReplySchema = z.object({ replyToken: z.string().max(32_768),
  text: z.string().trim().min(1).max(10_000), attachmentIds: EmailAttachmentIdsSchema.optional() }).strict()

export class ClientsDraftPreviewError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'ClientsDraftPreviewError'
  }
}

/** A human reads exactly the frozen Clients call. Recipients and subject are
 * resolved from its current source stream, just as the final SMTP send does. */
export const readClientsDraftPreview = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, approvalId: string,
  expectedConversationId?: string, files?: FileService,
  sourceAuthority: CommsSourceAuthorityDeps = {},
) => {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId) return null
  const approval = await prisma.approvalRequest.findFirst({ where: {
    id: approvalId, organizationId: actor.tenant.organizationId, status: 'pending',
    expiresAt: { gt: new Date() }, action: 'tool.invoke', toolName: 'clients_reply',
    requiredApproverUserId: actor.actor.actorId, AND: [approvalVisibilityWhere(actor)],
  }, select: { id: true, agentId: true, argsHash: true, resumeState: true, context: true,
    status: true, expiresAt: true, toolCallId: true, runId: true } })
  if (!approval?.agentId || !approval.runId || !approval.toolCallId || !isJsonRecord(approval.resumeState)) return null
  const original = approval.resumeState['args']
  const args = FrozenReplySchema.safeParse(original)
  if (!args.success || hashJsonValue(original) !== approval.argsHash) return null
  const token = decodeClientsReplyToken(args.data.replyToken)
  if (!token || (expectedConversationId && token.c !== expectedConversationId)) return null
  const access = await loadCommsConversationAccess(prisma, actor, token.c)
  if (!access?.permissions.canNote) return null
  const stream = await prisma.commsStream.findFirst({ where: {
    id: token.s, conversations: { some: { conversationId: token.c } },
    endpoint: { organizationId: actor.tenant.organizationId, provider: 'email', status: 'active' },
  }, include: { endpoint: { include: { mailboxConnection: true } } } })
  const connection = stream?.endpoint.mailboxConnection
  if (!stream || !connection || connection.status !== 'active'
    || connection.teamId !== stream.endpoint.teamId) return null
  const role = await findAgentChannelRole(prisma, { endpointId: stream.endpointId, agentId: approval.agentId })
  if (!role) return null
  const authority = await (await prepareCommsMailboxAgentAuthority(prisma, {
    endpointId: stream.endpointId, agentId: approval.agentId, sending: true,
  }, sourceAuthority))(prisma)
  if (authority === 'unavailable') throw new ClientsDraftPreviewError(503, 'AUTHORITY_UNAVAILABLE',
    'Mailbox permissions could not be checked. Try again.')
  if (authority !== 'allowed') return null
  const latest = await prisma.commsMessage.findFirst({ where: {
    conversationId: token.c, ...(token.e ? { id: token.m, streamId: token.s } : {}), kind: 'inbound',
    ...(token.e ? { providerDeletedAt: null } : { noReplyNeededAt: null, importedAt: null }),
  }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { id: true, streamId: true, rfcMessageId: true, occurredAt: true } })
  const conversation = access.conversation
  if (conversation.revision !== token.r || conversation.sendFenceRevision !== token.f
    || latest?.id !== token.m || latest.streamId !== token.s || !latest.rfcMessageId
    || conversation.assignedUserId || conversation.automationPausedAt) {
    throw new ClientsDraftPreviewError(409, 'DRAFT_CHANGED', 'The conversation changed. Ask for a new draft.')
  }
  let attachments
  if (args.data.attachmentIds?.length) {
    if (!files) return null
    try {
      const loaded = await loadMailSendFiles({ prisma, fileService: files }, actor, args.data.attachmentIds)
      attachments = loaded.map(file => ({ kind: 'file' as const, id: file.id, name: file.filename,
        contentType: file.mime, sizeBytes: String(file.bytes.length), downloadUrl: `/api/attachments/${file.id}`,
        thumbnailUrl: null, width: null, height: null, fetch: null }))
    } catch { return null }
  }
  let coveredEmails
  if (token.x && token.e) {
    const resolved = await readCommsEmailCoverage(prisma, { organizationId: actor.tenant.organizationId,
      endpointId: stream.endpointId, conversationId: token.c, streamId: token.s, messageId: token.m,
      messageIds: token.e, expected: token.x })
    if (!resolved || resolved.rows.some((row) => row.conversation.assignedUserId
      || row.conversation.automationPausedAt)) {
      throw new ClientsDraftPreviewError(409, 'DRAFT_CHANGED', 'The selected emails changed.')
    }
    for (const id of [...new Set(resolved.coverage.sources.map((source) => source.c))]) {
      if (!(await loadCommsConversationAccess(prisma, actor, id))?.permissions.canNote) return null
    }
    const streams = await prisma.commsStream.findMany({ where: { id: { in: token.x.map((source) => source.s) } },
      select: { id: true, subject: true } })
    coveredEmails = token.e.map((id) => {
      const row = resolved.rows.find((row) => row.id === id)!
      return { id, conversationId: row.conversationId, occurredAt: row.occurredAt.toISOString(),
        subject: streams.find((source) => source.id === row.streamId)?.subject || row.conversation.topic,
        replyTarget: id === token.m }
    })
  } else if (token.e) {
    const count = await prisma.commsMessage.count({ where: { conversationId: token.c, streamId: token.s,
      id: { in: token.e }, kind: 'inbound', providerDeletedAt: null } })
    if (count !== token.e.length)
      throw new ClientsDraftPreviewError(409, 'DRAFT_CHANGED', 'The selected emails changed.')
  }
  const disclosure = isJsonRecord(approval.context) ? approval.context['externalDisclosureSources'] : undefined
  return EmailDraftPreviewSchema.parse({ approvalId: approval.id, mailboxAddress: connection.address,
    to: [stream.customerAddress], cc: [], bcc: [], subject: stream.subject || conversation.topic || '',
    ...(token.e && latest ? { replyReference: {
      occurredAt: latest.occurredAt.toISOString(), coveredCount: token.e.length,
    } } : {}),
    ...(coveredEmails ? { coveredEmails } : {}),
    text: args.data.text, ...(attachments ? { attachments } : {}), externalDisclosureSources: Array.isArray(disclosure)
      ? disclosure.filter((entry): entry is string => typeof entry === 'string') : [],
    status: approval.status, expiresAt: approval.expiresAt.toISOString() })
}

/** The Inbox projects a pinned frozen proposal without exposing its activity channel. */
export const readConversationClientsDraftPreview = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, conversationId: string, files?: FileService,
  sourceAuthority: CommsSourceAuthorityDeps = {},
) => {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId) return null
  const access = await loadCommsConversationAccess(prisma, actor, conversationId)
  if (!access?.permissions.canNote || !access.conversation.agentThreadId) return null
  const approval = await prisma.approvalRequest.findFirst({ where: {
    organizationId: actor.tenant.organizationId, status: 'pending', action: 'tool.invoke', toolName: 'clients_reply',
    expiresAt: { gt: new Date() }, requiredApproverUserId: actor.actor.actorId,
    AND: [approvalVisibilityWhere(actor)],
    run: { threadId: access.conversation.agentThreadId, status: 'waiting_approval' },
  }, orderBy: { createdAt: 'desc' }, select: { id: true } })
  return approval ? readClientsDraftPreview(prisma, actor, approval.id, conversationId, files, sourceAuthority) : null
}
