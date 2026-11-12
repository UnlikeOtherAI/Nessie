import { Prisma } from '@prisma/client'
import {
  MailPresentToolInputSchema,
  MailPresentToolOutputSchema,
  MailComposeCardRecordSchema,
} from '@nessie/schemas'
import { resolveConnectedMailPresentationAccess } from '@nessie/team-admin'
import { runCardPostTool } from './cards.js'
import { buildMailComposeCard, MailComposeSchema } from './mail-compose-card.js'
import { prepareReplyAllCompose, type ReadComposeReplySource } from './mail-compose-reply.js'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import {
  mailPresentationReference,
  reviewUrlForMailPresentation,
} from './mail-presentation-reference.js'

const accessFor = async (
  context: BuiltinToolRuntimeContext,
  input: {
    accountId?: string
    draftId?: string
    mode: 'account' | 'thread' | 'compose'
    source: 'gmail' | 'mailbox'
  },
) => resolveConnectedMailPresentationAccess(context.prisma, {
  actorContext: context.actorContext,
  accountId: input.accountId,
  draftId: input.draftId,
  agentId: context.agentId,
  effectiveUserId: resolveEffectiveUserId(context),
  mode: input.mode,
  organizationId: context.channel.organizationId,
  source: input.source,
  teamId: resolveRunTeamId(context),
})

/**
 * Present an already-authorized connected-mail surface in the conversation.
 *
 * The message contains a strict, content-free pointer. Mail stays behind the
 * normal no-store API read path, and this tool has no send or content inputs.
 */
export const runMailPresentTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = MailPresentToolInputSchema.parse(input)
  const runContext = context.runContext
  if (!runContext) throw new Error('Unable to resolve the current conversation.')

  const access = await accessFor(context, args)
  // A doorway is derived from a private account even though it reads no body.
  // Stamp before the durable message write; otherwise an exception could leave
  // a pointer to somebody's mailbox unrestricted in a shared conversation.
  context.consumedSources?.add(access.basis)

  if (runContext.mailAutomation) {
    runContext.deferredMailDoorway = args
    return {
      inputSummary: `source=${args.source}; mode=${args.mode}; account=${args.accountId}`,
      outputPreview: JSON.stringify(MailPresentToolOutputSchema.parse({
        delivery: 'deferred', reviewUrl: reviewUrlForMailPresentation(args),
      })),
      toolName: 'mail_present',
    }
  }

  const created = await createAgentMessage(context.prisma, runContext, {
    agentId: context.agentId,
    content: 'Open mail.',
    metadata: {
      mailSurfaceDoorway: MailPresentToolInputSchema.parse(args),
    } as Prisma.InputJsonValue,
    role: 'assistant',
    threadId: context.run.threadId,
    ...(runContext.replyRootMessageId ? { rootMessageId: runContext.replyRootMessageId } : {}),
  })
  const reply = runContext.replyRootMessageId
    ? await applyRunReplyBookkeeping(context.prisma, runContext, created.createdAt)
    : undefined
  // The normal restricted-aware message signal is the only realtime effect.
  await publishMessageCreated(context.realtimeTransport, runContext, {
    content: created.content,
    messageId: created.id,
    role: 'assistant',
    ...(created.basis.length > 0 ? { restricted: true } : {}),
    ...(reply ? { reply } : {}),
  })

  const output = MailPresentToolOutputSchema.parse({
    messageId: created.id,
    reviewUrl: reviewUrlForMailPresentation(args),
  })
  return {
    inputSummary: `source=${args.source}; mode=${args.mode}; account=${args.accountId}`,
    outputPreview: JSON.stringify(output),
    toolName: 'mail_present',
    deliveredToConversation: true,
  }
}

/**
 * Post the canonical email form with immutable account/reply authority beside
 * its editable fields. A human Send uses the live Mail send route directly;
 * generic model-written cards cannot acquire this authority.
 */
export const runMailboxComposeTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  options: { readReplySource?: ReadComposeReplySource } = {},
): Promise<ToolExecutionResult> => {
  const args = MailComposeSchema.parse(input)
  const access = await accessFor(context, {
    accountId: args.accountId ?? args.connectionId,
    mode: 'compose',
    source: args.source,
  })
  context.consumedSources?.add(access.basis)
  const compose = args.replyAll
    ? await prepareReplyAllCompose(context, args, access.accountId, options.readReplySource) : args
  const pointer = { accountId: access.accountId, mode: 'compose' as const, source: args.source,
    ...(args.folder ? { folder: args.folder } : {}),
    ...(args.threadId ? { threadId: args.threadId } : {}) }
  const card = buildMailComposeCard(compose, pointer)
  const mailCompose = MailComposeCardRecordSchema.parse({
    accountId: access.accountId, source: args.source,
    ...(args.folder ? { folder: args.folder } : {}),
    ...(args.threadId ? { threadId: args.threadId } : {}),
    ...(compose.inReplyTo ? { inReplyTo: compose.inReplyTo } : {}),
    ...(args.inReplyToUid ? { inReplyToUid: args.inReplyToUid } : {}),
    ...(args.uidValidity ? { uidValidity: args.uidValidity } : {}),
  })
  const posted = await runCardPostTool(context, { card, wait: false }, { mailCompose })
  if (context.runContext?.mailAutomation) context.runContext.mailDecisionCardDelivered = true
  return {
    ...posted,
    inputSummary: `source=${args.source}; account=${access.accountId}`,
    outputPreview: JSON.stringify({
      ...JSON.parse(posted.outputPreview),
      mailPresentation: mailPresentationReference(pointer),
      ...(compose.inReplyTo ? { inReplyTo: compose.inReplyTo } : {}),
      ...(args.inReplyToUid ? { inReplyToUid: args.inReplyToUid } : {}),
      ...(args.uidValidity ? { uidValidity: args.uidValidity } : {}),
      instruction: 'The compose card is posted. Human Send authorizes and sends the edited email through Mail directly. '
        + 'Do not send it yourself or ask for a second approval. Edit opens Mail; Cancel closes without a model wake. '
        + 'No extra chat message is needed.',
    }),
    toolName: 'mailbox_compose',
  }
}
