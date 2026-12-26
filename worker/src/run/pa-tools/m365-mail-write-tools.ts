import { ConnectedMailOrganiseInputSchema, EmailAttachmentIdsSchema } from '@nessie/schemas'
import {
  attachMicrosoftDraftMessage,
  composeMicrosoftDraftForUser,
  organiseConnectedMailThreads,
  sendMicrosoftDraftForUser,
  updateMicrosoftDraftForUser,
  type MicrosoftDraftActionRecord,
} from '@nessie/team-admin'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { hasConsumedM365SendApproval } from '../execute/m365-send-approval.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import {
  DocumentIdsInputSchema,
  ForwardedAttachmentsInputSchema,
  loadRunMailSendFiles,
  renderRichAgentMailBody,
} from './email-attachments.js'
import { prepareMailPresentation, recordPrivateMailRead } from './mail-presentation-access.js'
import { mailPresentationReference } from './mail-presentation-reference.js'
import {
  AccountOnlySchema,
  deterministicKey,
  type M365MailDependencies,
  mailActorFor,
  resolveM365AccountForAgent,
  serviceDepsFor,
} from './m365-mail-shared.js'

const OrganiseSchema = AccountOnlySchema.extend({
  archive: z.boolean().optional(),
  flagged: z.boolean().optional(),
  markRead: z.boolean().optional(),
  moveToFolder: z.string().trim().min(1).max(200).optional(),
  threadIds: z.array(z.string().min(1).max(500)).min(1).max(25),
  trash: z.boolean().optional(),
}).strict()

const ComposeSchema = AccountOnlySchema.extend({
  attachmentIds: EmailAttachmentIdsSchema.optional(),
  bcc: z.array(z.string()).max(50).optional(),
  body: z.string().min(1).max(100_000),
  cc: z.array(z.string()).max(50).optional(),
  documentIds: DocumentIdsInputSchema.optional(),
  draftId: z.string().uuid().optional(),
  format: z.enum(['plain', 'rich']).optional(),
  forwardedAttachments: ForwardedAttachmentsInputSchema.optional(),
  inReplyTo: z.string().min(1).max(1_000).optional(),
  references: z.array(z.string().min(1).max(1_000)).max(50).optional(),
  replyToThreadId: z.string().min(1).max(500).optional(),
  subject: z.string().max(500),
  to: z.array(z.string()).min(1).max(50),
}).strict()

const SendSchema = AccountOnlySchema.extend({
  attachmentIds: EmailAttachmentIdsSchema.optional(),
  bcc: z.array(z.string()).max(50).optional(),
  body: z.string().max(100_000).optional(),
  cc: z.array(z.string()).max(50).optional(),
  documentIds: DocumentIdsInputSchema.optional(),
  draftId: z.string().uuid().optional(),
  expectedFingerprint: z.string().min(1).max(200).optional(),
  format: z.enum(['plain', 'rich']).optional(),
  forwardedAttachments: ForwardedAttachmentsInputSchema.optional(),
  inReplyTo: z.string().min(1).max(1_000).optional(),
  replyToThreadId: z.string().min(1).max(500).optional(),
  subject: z.string().max(500).optional(),
  to: z.array(z.string()).min(1).max(50).optional(),
}).strict().superRefine((input, ctx) => {
  if (!input.draftId && (!input.to?.length || input.subject === undefined || input.body === undefined)) {
    ctx.addIssue({ code: 'custom', message: 'Provide either draftId or to, subject, and body.' })
  }
})

const postMicrosoftDraftDoorway = async (
  context: BuiltinToolRuntimeContext,
  action: MicrosoftDraftActionRecord,
): Promise<string | null> => {
  recordPrivateMailRead(context, action.ownerUserId)
  const runContext = context.runContext
  if (!runContext) return null
  const pointer = { accountId: action.connectionId, draftId: action.id, mode: 'compose', source: 'microsoft' } as const
  const prepare = () => prepareMailPresentation(context, pointer)
  const access = await prepare()
  if (runContext.mailAutomation) {
    runContext.mailAutomationNeedsAttention = true
    runContext.deferredMailDoorway = { pointer, prepare }
    return null
  }
  const message = await context.prisma.$transaction(async (tx) => {
    await access.authorizePost(tx)
    const created = await createAgentMessage(tx, runContext, {
      agentId: context.agentId,
      content: 'Microsoft 365 draft ready. Open Mail to review and send it.',
      metadata: { mailSurfaceDoorway: pointer },
      role: 'assistant',
      threadId: context.run.threadId,
      ...(runContext.replyRootMessageId ? { rootMessageId: runContext.replyRootMessageId } : {}),
    })
    await attachMicrosoftDraftMessage(tx, action.id, created.id)
    return created
  })
  const reply = runContext.replyRootMessageId
    ? await applyRunReplyBookkeeping(context.prisma, runContext, message.createdAt)
    : undefined
  await publishMessageCreated(context.realtimeTransport, runContext, {
    content: message.content,
    messageId: message.id,
    role: 'assistant',
    ...(message.basis.length > 0 ? { restricted: true } : {}),
    ...(reply ? { reply } : {}),
  })
  return message.id
}

export const runM365OrganiseTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: M365MailDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = OrganiseSchema.parse(input)
  const { accountId, userId } = await resolveM365AccountForAgent(context, 'mail.write', args.accountId)
  const actions: Array<{ action: z.infer<typeof ConnectedMailOrganiseInputSchema>['action']; targetFolder?: string }> = []
  if (args.markRead !== undefined) actions.push({ action: args.markRead ? 'mark_read' : 'mark_unread' })
  if (args.flagged !== undefined) actions.push({ action: args.flagged ? 'flag' : 'unflag' })
  if (args.moveToFolder) actions.push({ action: 'move', targetFolder: args.moveToFolder })
  else if (args.archive) actions.push({ action: 'archive' })
  else if (args.trash) actions.push({ action: 'trash' })
  if (actions.length === 0) {
    throw new Error('Specify at least one change: markRead, flagged, archive, trash, or moveToFolder.')
  }

  const results = []
  for (const change of actions) {
    results.push(await organiseConnectedMailThreads(context.prisma, mailActorFor(context, userId), {
      accountId,
      action: change.action,
      source: 'microsoft',
      ...(change.targetFolder ? { targetFolder: change.targetFolder } : {}),
      threadIds: args.threadIds,
    }, serviceDepsFor(context, deps)))
  }

  return {
    connectorUsage: {
      calls: results.length,
      connectorType: 'email',
      operation: 'mail.organise',
      target: accountId,
      unitType: 'threads',
      units: args.threadIds.length,
    },
    inputSummary: `threadIds=${args.threadIds.length}`,
    outputPreview: JSON.stringify({ accountId, results }),
    toolName: 'm365_organise',
  }
}

export const runM365ComposeTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: M365MailDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = ComposeSchema.parse(input)
  const { accountId, userId } = await resolveM365AccountForAgent(context, 'mail.write', args.accountId)
  const files = await loadRunMailSendFiles(context, {
    attachmentIds: args.attachmentIds,
    documentIds: args.documentIds,
    forwardedAttachments: args.forwardedAttachments,
    serviceDeps: serviceDepsFor(context, deps),
  })
  const rendered = renderRichAgentMailBody(args.body, args.format ?? 'rich')
  const message = {
    attachments: files.map((file) => ({ content: file.bytes, filename: file.filename, mimeType: file.mime })),
    ...(args.bcc ? { bcc: args.bcc } : {}),
    body: rendered.html ?? rendered.text,
    ...(args.cc ? { cc: args.cc } : {}),
    format: rendered.html ? ('rich' as const) : ('plain' as const),
    ...(args.inReplyTo ? { inReplyTo: args.inReplyTo } : {}),
    ...(args.replyToThreadId ? { providerThreadId: args.replyToThreadId } : {}),
    subject: args.subject,
    to: args.to,
  }
  const teamId = resolveRunTeamId(context)
  const draftDeps = {
    encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
    fetchImpl: serviceDepsFor(context, deps).fetchImpl,
  }
  const action = args.draftId
    ? await updateMicrosoftDraftForUser(context.prisma, {
        connectionId: accountId,
        draftActionId: args.draftId,
        message,
        organizationId: context.channel.organizationId,
        ...(args.replyToThreadId ? { providerThreadId: args.replyToThreadId } : {}),
        teamId,
        userId,
      }, draftDeps)
    : await composeMicrosoftDraftForUser(context.prisma, {
        connectionId: accountId,
        idempotencyKey: deterministicKey('m365-draft', context, args),
        message,
        organizationId: context.channel.organizationId,
        ...(args.replyToThreadId ? { providerThreadId: args.replyToThreadId } : {}),
        teamId,
        userId,
      }, draftDeps)

  await postMicrosoftDraftDoorway(context, action)
  const presentation = mailPresentationReference({
    accountId: action.connectionId,
    draftId: action.id,
    mode: 'compose',
    source: 'microsoft',
  })
  return {
    connectorUsage: {
      calls: 1,
      connectorType: 'email',
      operation: 'mail.compose',
      target: accountId,
      unitType: 'drafts',
      units: 1,
    },
    inputSummary: `to=${args.to.length} subject=${args.subject.slice(0, 60)}`,
    outputPreview: JSON.stringify({
      draftId: action.id,
      mailPresentation: presentation,
      revision: action.revision,
      state: action.state,
      note: 'A restricted Microsoft 365 compose doorway is in chat. Do not send without explicit human approval.',
    }),
    toolName: 'm365_compose',
  }
}

export const runM365SendTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: M365MailDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = SendSchema.parse(input)
  const { accountId, userId } = await resolveM365AccountForAgent(context, 'mail.send', args.accountId)
  const consumed = await hasConsumedM365SendApproval(context, {
    connectionId: accountId,
    ...(args.draftId
      ? { draftId: args.draftId, expectedFingerprint: args.expectedFingerprint }
      : {
          directArgs: {
            attachmentIds: args.attachmentIds,
            bcc: args.bcc,
            body: args.body,
            cc: args.cc,
            documentIds: args.documentIds,
            format: args.format,
            forwardedAttachments: args.forwardedAttachments,
            inReplyTo: args.inReplyTo,
            replyToThreadId: args.replyToThreadId,
            subject: args.subject,
            to: args.to,
          },
        }),
  }, userId)
  if (!consumed) {
    throw new Error('Explicit human approval is required before sending this Microsoft 365 email.')
  }

  const teamId = resolveRunTeamId(context)
  const draftDeps = {
    encryptionSecret: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
    fetchImpl: serviceDepsFor(context, deps).fetchImpl,
  }
  let draftActionId = args.draftId
  let expectedFingerprint = args.expectedFingerprint
  if (!draftActionId) {
    const files = await loadRunMailSendFiles(context, {
      attachmentIds: args.attachmentIds,
      documentIds: args.documentIds,
      forwardedAttachments: args.forwardedAttachments,
      serviceDeps: serviceDepsFor(context, deps),
    })
    const rendered = renderRichAgentMailBody(args.body!, args.format ?? 'rich')
    const draft = await composeMicrosoftDraftForUser(context.prisma, {
      connectionId: accountId,
      idempotencyKey: deterministicKey('m365-send-draft', context, args),
      message: {
        attachments: files.map((file) => ({ content: file.bytes, filename: file.filename, mimeType: file.mime })),
        ...(args.bcc ? { bcc: args.bcc } : {}),
        body: rendered.html ?? rendered.text,
        ...(args.cc ? { cc: args.cc } : {}),
        format: rendered.html ? 'rich' : 'plain',
        ...(args.inReplyTo ? { inReplyTo: args.inReplyTo } : {}),
        ...(args.replyToThreadId ? { providerThreadId: args.replyToThreadId } : {}),
        subject: args.subject!,
        to: args.to!,
      },
      organizationId: context.channel.organizationId,
      ...(args.replyToThreadId ? { providerThreadId: args.replyToThreadId } : {}),
      teamId,
      userId,
    }, draftDeps)
    draftActionId = draft.id
    expectedFingerprint = draft.contentFingerprint
  }

  const result = await sendMicrosoftDraftForUser(context.prisma, {
    connectionId: accountId,
    draftActionId,
    ...(expectedFingerprint ? { expectedFingerprint } : {}),
    organizationId: context.channel.organizationId,
    teamId,
    userId,
  }, draftDeps)

  return {
    connectorUsage: {
      calls: 1,
      connectorType: 'email',
      operation: 'mail.send',
      target: accountId,
      unitType: 'messages',
      units: 1,
    },
    inputSummary: `accountId=${accountId}${draftActionId ? `; draftId=${draftActionId}` : ''}`,
    outputPreview: JSON.stringify(result.status === 'held'
      ? {
          mailPresentation: mailPresentationReference({ accountId, mode: 'account', source: 'microsoft' }),
          status: 'sending',
          undoUntil: result.sendAfter.toISOString(),
        }
      : {
          mailPresentation: mailPresentationReference({ accountId, mode: 'account', source: 'microsoft' }),
          messageId: result.sentMessageId,
          status: 'sent',
        }),
    toolName: 'm365_send',
  }
}
