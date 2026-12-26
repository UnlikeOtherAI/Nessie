import { prepareMailPresentation, recordPrivateMailRead } from './mail-presentation-access.js'
import { createHash } from 'node:crypto'
import { EmailAttachmentIdsSchema } from '@nessie/schemas'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'
import {
  getGmailMessage,
  getGmailThread,
  searchGmailThreads,
} from '@nessie/comms-google'
import {
  attachDraftMessage,
  composeDraftForUser,
  listConnectedMailAccounts,
  loadUserGoogleCommsCredential,
  signaturePersonName,
  updateDraftForUser,
  type GmailDraftActionRecord,
} from '@nessie/team-admin'
import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'
import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import {
  explainGoogleFailure,
  resolveGoogleActingUserId,
} from './google-access.js'
import { resolveRunTeamId } from './access.js'
import {
  DocumentIdsInputSchema,
  ForwardedAttachmentsInputSchema,
  loadRunMailSendFiles,
  renderRichAgentMailBody,
} from './email-attachments.js'
import { serializeMailboxResult } from './mailbox-overflow.js'
import {
  appendMailPresentationReferences,
  mailPresentationReference,
} from './mail-presentation-reference.js'

/**
 * Gmail tools. Reads go live to Gmail rather than the `CommsEvent` store: the
 * store is the async index, and "what did Jana say this morning" must not
 * depend on whether a Pub/Sub push has landed.
 */

/**
 * Provider fetches carry their own timeout: safeFetch sets none, so a Gmail
 * endpoint that accepts the connection and then stalls would outlive the
 * loop's per-tool timeout, leaving the socket orphaned against the worker's
 * pool while the loop reports a timeout and possibly retries a mutating call
 * that later completes. Same precedent as the web fetch in content-tools.
 * `timeoutMs` is a parameter only so a test can shrink it; production callers
 * never pass it. The signal is MERGED into the caller's init, never a
 * replacement for it.
 */
const GOOGLE_PROVIDER_TIMEOUT_MS = 15_000

// Exported for the fetch-timeout test; the tool handlers in this module are
// the only production callers.
export const gmailFetch = async (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
  timeoutMs: number = GOOGLE_PROVIDER_TIMEOUT_MS,
): Promise<{
  body: Response['body']
  headers: Response['headers']
  ok: boolean
  status: number
  json: () => Promise<unknown>
  text: () => Promise<string>
}> => {
  const response = await safeFetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  })
  return {
    body: response.body,
    headers: response.headers,
    ok: response.ok,
    status: response.status,
    json: () => response.json(),
    text: () => response.text(),
  }
}

const encryptionSecret = () => resolveWorkerAtRestKeyRing()

const SearchSchema = z.object({
  query: z.string().max(500).optional(),
  maxResults: z.number().int().min(1).max(50).optional(),
}).strict()

const ThreadSchema = z.object({ threadId: z.string().min(1) }).strict()
const MessageSchema = z.object({ messageId: z.string().min(1) }).strict()

const GmailDraftCreateBaseSchema = z.object({
  accountId: z.string().uuid().optional(),
  attachmentIds: EmailAttachmentIdsSchema.optional(),
  documentIds: DocumentIdsInputSchema.optional(),
  forwardedAttachments: ForwardedAttachmentsInputSchema.optional(),
  to: z.array(z.string()).min(1).max(50),
  cc: z.array(z.string()).max(50).optional(),
  bcc: z.array(z.string()).max(50).optional(),
  subject: z.string().max(500),
  body: z.string().max(100_000),
  format: z.enum(['plain', 'rich']).optional(),
  replyToThreadId: z.string().optional(),
  replyToMessageId: z.string().min(1).max(1_000).optional(),
}).strict()

export const GmailDraftCreateSchema = GmailDraftCreateBaseSchema.refine(
  (input) => Boolean(input.replyToThreadId) === Boolean(input.replyToMessageId),
  'A Gmail reply needs both its thread and RFC Message-ID.',
)

const DraftUpdateSchema = GmailDraftCreateBaseSchema.omit({ replyToMessageId: true, replyToThreadId: true }).extend({
  draftId: z.string().uuid(),
}).strict()

export const gmailReplyMessage = (args: z.infer<typeof GmailDraftCreateSchema>) => {
  const rendered = renderRichAgentMailBody(args.body, args.format ?? 'plain')
  return {
    to: args.to,
    ...(args.cc ? { cc: args.cc } : {}),
    ...(args.bcc ? { bcc: args.bcc } : {}),
    subject: args.subject,
    body: rendered.text,
    ...(rendered.html ? { format: 'rich' as const, html: rendered.html } : {}),
    ...(args.replyToMessageId
      ? { inReplyTo: args.replyToMessageId, references: [args.replyToMessageId] }
      : {}),
  }
}

/**
 * A provider draft is an external side effect. Replaying a durable run must
 * name the same action, even after Gmail accepted the create while the worker
 * died before persisting its returned draft id.
 */
export const gmailDraftCreateIdempotencyKey = (
  context: Pick<BuiltinToolRuntimeContext, 'run' | 'toolCallId'>,
  args: Record<string, unknown>,
): string => {
  if (context.toolCallId) return `gmail-draft:${context.run.id}:${context.toolCallId}`
  const deterministicInput = JSON.stringify(args, Object.keys(args).sort())
  const digest = createHash('sha256').update(deterministicInput).digest('hex')
  return `gmail-draft:${context.run.id}:recovered:${digest}`
}

/** Load a scope-checked, refreshed credential, or refuse in words. */
const credentialFor = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: Parameters<typeof getGoogleCapability>[0],
  userId: string,
  connectionId?: string,
) => {
  try {
    return await loadUserGoogleCommsCredential(context.prisma, {
      gmailAgentId: context.agentId,
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId(context),
      userId,
      ...(connectionId ? { connectionId } : {}),
      requiredScopes: getGoogleCapability(capabilityId).scopes,
      capabilityId,
      encryptionSecret: encryptionSecret(),
    })
  } catch (error) {
    return explainGoogleFailure(context, capabilityId, userId, error)
  }
}

export const runGmailAccountsListTool = async (
  context: BuiltinToolRuntimeContext,
): Promise<ToolExecutionResult> => {
  const userId = resolveGoogleActingUserId(context)
  recordPrivateMailRead(context, userId)
  const accounts = await listConnectedMailAccounts(context.prisma, {
    gmailAgentId: context.agentId,
    organizationId: context.channel.organizationId,
    teamId: resolveRunTeamId(context),
    userId,
  })
  return {
    inputSummary: '',
    outputPreview: JSON.stringify({
      accounts: accounts.filter((account) => account.source === 'gmail'),
    }),
    toolName: 'gmail_accounts_list',
  }
}

export const runGmailSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = SearchSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await credentialFor(context, 'gmail.read', userId)
  // Stamp the basis BEFORE the read returns: the obligation is on the read, and
  // a throw after a successful fetch would otherwise leave the run unrestricted.
  recordPrivateMailRead(context, credential.ownerUserId)

  const threads = await searchGmailThreads(
    gmailFetch,
    credential.credential.accessToken,
    {
      ...(args.query ? { query: args.query } : {}),
      ...(args.maxResults ? { maxResults: args.maxResults } : {}),
    },
  )
  await prepareMailPresentation(context, { accountId: credential.id, mode: 'account', source: 'gmail' })
  const outputPreview = serializeMailboxResult(threads, {
    what: 'search result',
    delegateTask: `Search the mailbox for ${args.query ?? 'recent mail'} and `
      + 'report back what matters: who, what they want, and anything needing '
      + 'a reply. Do not quote messages in full.',
  })
  return {
    inputSummary: `query=${args.query ?? '(recent)'}`,
    outputPreview: appendMailPresentationReferences(outputPreview, threads.map((thread) =>
      mailPresentationReference({
        accountId: credential.id,
        mode: 'thread',
        source: 'gmail',
        threadId: thread.threadId,
      }))),
    toolName: 'gmail_search',
  }
}

export const runGmailThreadReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  fetchThread: Parameters<typeof getGmailThread>[0] = gmailFetch,
): Promise<ToolExecutionResult> => {
  const args = ThreadSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await credentialFor(context, 'gmail.read', userId)
  recordPrivateMailRead(context, credential.ownerUserId)
  const messages = await getGmailThread(
    fetchThread,
    credential.credential.accessToken,
    args.threadId,
  )
  await prepareMailPresentation(context, { accountId: credential.id, mode: 'account', source: 'gmail' })
  const outputPreview = serializeMailboxResult(messages, {
    what: 'thread',
    delegateTask: `Read Gmail thread ${args.threadId} with gmail_thread_read `
      + 'and summarise the exchange: who said what, what was decided, and what '
      + 'is still open.',
  })
  return {
    inputSummary: `threadId=${args.threadId}`,
    outputPreview: appendMailPresentationReferences(outputPreview, [
      mailPresentationReference({
        accountId: credential.id,
        mode: 'thread',
        source: 'gmail',
        threadId: args.threadId,
      }),
    ]),
    toolName: 'gmail_thread_read',
  }
}

export const runGmailMessageReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = MessageSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await credentialFor(context, 'gmail.read', userId)
  recordPrivateMailRead(context, credential.ownerUserId)
  const message = await getGmailMessage(
    gmailFetch,
    credential.credential.accessToken,
    args.messageId,
  )
  await prepareMailPresentation(context, { accountId: credential.id, mode: 'account', source: 'gmail' })
  const outputPreview = serializeMailboxResult(message, {
    what: 'message',
    delegateTask: `Read Gmail message ${args.messageId} with `
      + 'gmail_message_read and summarise what it says and what it asks for.',
  })
  return {
    inputSummary: `messageId=${args.messageId}`,
    outputPreview: appendMailPresentationReferences(outputPreview, [
      mailPresentationReference({
        accountId: credential.id,
        mode: 'thread',
        source: 'gmail',
        threadId: message.threadId,
      }),
    ]),
    toolName: 'gmail_message_read',
  }
}

/**
 * Post the content-free draft doorway.
 *
 * A Gmail draft includes the recipient and message body, so this must follow
 * the same disclosure-stamped write and restricted realtime path as a reply.
 * The live Mail API, not durable chat content or metadata, renders the draft.
 */
export const postGmailDraftDoorway = async (
  context: BuiltinToolRuntimeContext,
  action: GmailDraftActionRecord,
): Promise<string | null> => {
  recordPrivateMailRead(context, action.ownerUserId)
  const runContext = context.runContext
  if (!runContext) return null
  const pointer = { accountId: action.connectionId, draftId: action.id, mode: 'compose', source: 'gmail' } as const
  const prepare = () => prepareMailPresentation(context, pointer)
  const access = await prepare()
  if (runContext.mailAutomation) {
    runContext.mailAutomationNeedsAttention = true
    runContext.deferredMailDoorway = { pointer, prepare }
    return null
  }
  const message = await context.prisma.$transaction(async tx => {
    await access.authorizePost(tx)
    const created = await createAgentMessage(tx, runContext, {
      agentId: context.agentId,
      content: 'Draft ready. Open Mail to review and send it.',
      metadata: { mailSurfaceDoorway: pointer },
      role: 'assistant',
      threadId: context.run.threadId,
      ...(runContext.replyRootMessageId ? { rootMessageId: runContext.replyRootMessageId } : {}),
    })
    await attachDraftMessage(tx, action.id, created.id)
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

export const runGmailDraftCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = GmailDraftCreateSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  try {
    const attachments = (await loadRunMailSendFiles(context, {
      attachmentIds: args.attachmentIds,
      documentIds: args.documentIds,
      forwardedAttachments: args.forwardedAttachments,
    })).map((file) => ({ filename: file.filename, mimeType: file.mime, content: file.bytes }))
    const action = await composeDraftForUser(
      context.prisma,
      {
        ...(args.accountId ? { connectionId: args.accountId } : {}),
        gmailAgentId: context.agentId,
        organizationId: context.channel.organizationId,
        idempotencyKey: gmailDraftCreateIdempotencyKey(context, args),
        teamId: resolveRunTeamId(context),
        userId,
        signatureAuthor: { kind: 'agent', agentId: context.agentId },
        message: { ...gmailReplyMessage(args), attachments },
        ...(args.replyToThreadId ? { providerThreadId: args.replyToThreadId } : {}),
      },
      { encryptionSecret: encryptionSecret(),
        signaturePersonName: signaturePersonName(context.prisma, context.actorContext, context.personDisplays) },
    )
    await postGmailDraftDoorway(context, action)
    const presentation = mailPresentationReference({
      accountId: action.connectionId,
      draftId: action.id,
      mode: 'compose',
      source: 'gmail',
    })
    return {
      inputSummary: `to=${args.to.length} subject=${args.subject.slice(0, 60)}`,
      outputPreview: JSON.stringify({
        draftId: action.id,
        mailPresentation: presentation,
        state: action.state,
        note: 'A restricted Open Mail doorway is in the chat. Do not send it '
          + 'yourself unless the person asks you to.',
      }),
      toolName: 'gmail_draft_create',
    }
  } catch (error) {
    return explainGoogleFailure(context, 'gmail.compose', userId, error)
  }
}

export const runGmailDraftUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = DraftUpdateSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  try {
    const attachments = (await loadRunMailSendFiles(context, {
      attachmentIds: args.attachmentIds,
      documentIds: args.documentIds,
      forwardedAttachments: args.forwardedAttachments,
    })).map((file) => ({ filename: file.filename, mimeType: file.mime, content: file.bytes }))
    const rendered = renderRichAgentMailBody(args.body, args.format ?? 'plain')
    const action = await updateDraftForUser(
      context.prisma,
      {
        ...(args.accountId ? { connectionId: args.accountId } : {}),
        gmailAgentId: context.agentId,
        organizationId: context.channel.organizationId,
        teamId: resolveRunTeamId(context),
        userId,
        draftActionId: args.draftId,
        message: {
          attachments,
          to: args.to,
          ...(args.cc ? { cc: args.cc } : {}),
          ...(args.bcc ? { bcc: args.bcc } : {}),
          subject: args.subject,
          body: rendered.text,
          ...(rendered.html ? { format: 'rich' as const, html: rendered.html } : {}),
        },
      },
      { encryptionSecret: encryptionSecret() },
    )
    return {
      inputSummary: `draftId=${args.draftId}`,
      outputPreview: JSON.stringify({
        draftId: action.id,
        mailPresentation: mailPresentationReference({
          accountId: action.connectionId,
          draftId: action.id,
          mode: 'compose',
          source: 'gmail',
        }),
        revision: action.revision,
        note: 'The existing Open Mail doorway now shows the new text. Any approval '
          + 'given for the previous version no longer applies.',
      }),
      toolName: 'gmail_draft_update',
    }
  } catch (error) {
    return explainGoogleFailure(context, 'gmail.compose', userId, error)
  }
}
