import { Readable } from 'node:stream'

import { getGoogleCapability } from '@nessie/schemas'
import {
  getGmailAttachment,
  getGmailMessage,
  GoogleResponseTooLargeError,
  listGmailLabels,
  modifyGmailThread,
  respondToEvent,
  searchGoogleContacts,
  trashGmailThread,
  type GmailMessageDetail,
} from '@nessie/comms-google'
import { loadUserGoogleCommsCredential } from '@nessie/team-admin'
import { attributionFromActorContext, safeFetch } from '@nessie/runtime'
import { z } from 'zod'
import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'

import { FETCHED_FILE_MAX_BYTES, fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import {
  explainGoogleFailure,
  recordGoogleRead,
  resolveGoogleActingUserId,
} from './google-access.js'
import { resolveRunTeamId } from './access.js'
import { serializeMailboxResult } from './mailbox-overflow.js'

/**
 * The tidying and lookup tools: labels, archive, trash, RSVP, contacts, and
 * reading or saving an attachment.
 */

/**
 * Provider fetches carry their own timeout: safeFetch sets none, so a Google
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
export const googleFetch = async (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
  timeoutMs: number = GOOGLE_PROVIDER_TIMEOUT_MS,
) => {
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

const credentialFor = async (
  context: BuiltinToolRuntimeContext,
  capabilityId: Parameters<typeof getGoogleCapability>[0],
  userId: string,
) => {
  try {
    return await loadUserGoogleCommsCredential(context.prisma, {
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId(context),
      userId,
      requiredScopes: getGoogleCapability(capabilityId).scopes,
      capabilityId,
      encryptionSecret: encryptionSecret(),
    })
  } catch (error) {
    return explainGoogleFailure(context, capabilityId, userId, error)
  }
}

/**
 * The production path always uses the credential coordinator and IP-pinned
 * transport above. Keeping these dependencies injectable lets the unit test
 * assert the exact Gmail mutation without weakening either boundary.
 */
type GmailOrganiseDependencies = {
  credentialFor?: typeof credentialFor
  modifyGmailThread?: typeof modifyGmailThread
  trashGmailThread?: typeof trashGmailThread
}

type GmailLabelsListDependencies = {
  credentialFor?: typeof credentialFor
  listGmailLabels?: typeof listGmailLabels
}

type GmailAttachmentSaveDependencies = {
  credentialFor?: typeof credentialFor
  getGmailAttachment?: typeof getGmailAttachment
  getGmailMessage?: typeof getGmailMessage
}

const OrganiseSchema = z.object({
  threadId: z.string().min(1),
  addLabelIds: z.array(z.string()).max(20).optional(),
  removeLabelIds: z.array(z.string()).max(20).optional(),
  archive: z.boolean().optional(),
  markRead: z.boolean().optional(),
  trash: z.boolean().optional(),
}).strict()

const AttachmentSchema = z.object({
  messageId: z.string().min(1),
  attachmentId: z.string().min(1),
}).strict()

const ContactsSchema = z.object({ query: z.string().min(1).max(200) }).strict()

const RespondSchema = z.object({
  calendarId: z.string().optional(),
  eventId: z.string().min(1),
  response: z.enum(['accepted', 'declined', 'tentative']),
  comment: z.string().max(2000).optional(),
}).strict()

export const runGmailLabelsListTool = async (
  context: BuiltinToolRuntimeContext,
  _input: Record<string, unknown>,
  dependencies: GmailLabelsListDependencies = {},
): Promise<ToolExecutionResult> => {
  const userId = resolveGoogleActingUserId(context)
  const credential = await (dependencies.credentialFor ?? credentialFor)(
    context,
    'gmail.read',
    userId,
  )
  recordGoogleRead(context, credential.ownerUserId)
  const labels = await (dependencies.listGmailLabels ?? listGmailLabels)(
    googleFetch,
    credential.credential.accessToken,
  )
  return {
    inputSummary: '',
    outputPreview: serializeMailboxResult(labels, {
      what: 'label list',
      delegateTask: 'List the mailbox labels with gmail_labels_list and report '
        + 'the ones that look relevant.',
    }),
    toolName: 'gmail_labels_list',
  }
}

/**
 * Archiving and marking read are label changes in Gmail (`INBOX`, `UNREAD`),
 * so they are folded into one call here rather than three tools that would
 * drift apart. Trash is a separate endpoint and happens last, because a
 * trashed thread's other label changes no longer matter.
 */
export const runGmailOrganiseTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GmailOrganiseDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = OrganiseSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await (dependencies.credentialFor ?? credentialFor)(
    context,
    'gmail.modify',
    userId,
  )
  recordGoogleRead(context, credential.ownerUserId)

  const addLabelIds = [...(args.addLabelIds ?? [])]
  const removeLabelIds = [...(args.removeLabelIds ?? [])]
  if (args.archive === true) removeLabelIds.push('INBOX')
  if (args.archive === false) addLabelIds.push('INBOX')
  if (args.markRead === true) removeLabelIds.push('UNREAD')
  if (args.markRead === false) addLabelIds.push('UNREAD')

  if (addLabelIds.length > 0 || removeLabelIds.length > 0) {
    await (dependencies.modifyGmailThread ?? modifyGmailThread)(
      googleFetch,
      credential.credential.accessToken,
      {
        threadId: args.threadId,
        addLabelIds,
        removeLabelIds,
      },
    )
  }
  if (args.trash) {
    await (dependencies.trashGmailThread ?? trashGmailThread)(
      googleFetch,
      credential.credential.accessToken,
      args.threadId,
    )
  }
  return {
    inputSummary: `threadId=${args.threadId}`,
    outputPreview: JSON.stringify({
      threadId: args.threadId,
      applied: addLabelIds,
      removed: removeLabelIds,
      trashed: args.trash === true,
    }),
    toolName: 'gmail_organise',
  }
}

/**
 * Read an attachment.
 *
 * The bytes are decoded and their text handed back when the file is textual;
 * anything else is reported with its size rather than pretending to have read
 * it. Nothing is stored: `gmail_attachment_save` keeps a file, which
 * `attachment_read` then reads — a PDF by page.
 */
export const runGmailAttachmentReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AttachmentSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await credentialFor(context, 'gmail.read', userId)
  recordGoogleRead(context, credential.ownerUserId)

  const bytes = await getGmailAttachment(
    googleFetch,
    credential.credential.accessToken,
    args,
  )
  // A quick, content-based check: valid UTF-8 with no NUL bytes reads as text.
  // Guessing from the filename would be wrong for the common untyped cases.
  const isText = !bytes.includes(0)
  const text = isText ? bytes.toString('utf8') : ''
  return {
    inputSummary: `messageId=${args.messageId}`,
    outputPreview: isText
      ? serializeMailboxResult(
          { sizeBytes: bytes.byteLength, text },
          {
            what: 'attachment',
            delegateTask: `Read attachment ${args.attachmentId} on message `
              + `${args.messageId} with gmail_attachment_read and summarise it.`,
          },
        )
      : JSON.stringify({
          sizeBytes: bytes.byteLength,
          note: 'This attachment is not text, so I cannot read it here. Ask the '
            + 'person to open it, or work from what the message says about it.',
        }),
    toolName: 'gmail_attachment_read',
  }
}

type ListedAttachment = GmailMessageDetail['attachments'][number]

const FETCHED_FILE_MAX_MIB = `${FETCHED_FILE_MAX_BYTES / (1024 * 1024)} MiB`

const tooLargeToSave = (sizeBytes: number | null): Error => new Error(
  `That attachment is ${sizeBytes === null ? `larger than ${FETCHED_FILE_MAX_MIB}` : `${sizeBytes} bytes`}; `
  + `a file saved from mail may be at most ${FETCHED_FILE_MAX_BYTES} bytes (${FETCHED_FILE_MAX_MIB}), so `
  + 'nothing was saved. Ask the person to download it themselves.',
)

/**
 * The listed attachment these bytes are. Gmail can mint a fresh attachment id
 * each time it lists a message, so the id the model read earlier need not be
 * in this listing — but it still fetches the same bytes, and the listing says
 * every attachment's size. The part is the one listed at exactly that size;
 * several at that size must agree on name and type, or which file this is
 * cannot be told and nothing is guessed.
 */
const listedPartOfSize = (attachments: readonly ListedAttachment[], sizeBytes: number): ListedAttachment => {
  const sameSize = attachments.filter((attachment) => attachment.sizeBytes === sizeBytes)
  const names = new Set(sameSize.map((attachment) => `${attachment.filename}\0${attachment.mimeType}`))
  const part = sameSize[0]
  if (!part) {
    throw new Error(
      'That attachment id is not a file this message lists. Read the message with gmail_message_read '
      + 'and use an attachmentId from it.',
    )
  }
  if (names.size > 1) {
    throw new Error(
      `This message lists ${sameSize.length} different files of exactly that size, so which one this is `
      + 'cannot be told. Nothing was saved; ask the person to save the file they mean themselves.',
    )
  }
  return part
}

/**
 * Save an attachment as a file the mailbox's owner holds.
 *
 * The bytes come over the credential the reads use and land through the one
 * `FileService` as a pending upload of the mailbox's owner — the person the
 * call acts as — so `attachment_read` reads it back and `send_message` can
 * attach it. Its name and type come from the message, never from the model.
 * It is a read of the mailbox, so the owner's scope is stamped before a byte
 * is fetched, exactly as the other reads do; a later `attachment_read` of the
 * saved file stamps the same person again.
 */
export const runGmailAttachmentSaveTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GmailAttachmentSaveDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = AttachmentSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await (dependencies.credentialFor ?? credentialFor)(context, 'gmail.read', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const accessToken = credential.credential.accessToken

  const message = await (dependencies.getGmailMessage ?? getGmailMessage)(googleFetch, accessToken, args.messageId)
  const named = message.attachments.find((attachment) => attachment.attachmentId === args.attachmentId)
  if (named && named.sizeBytes > FETCHED_FILE_MAX_BYTES) throw tooLargeToSave(named.sizeBytes)
  let bytes: Buffer
  try {
    bytes = await (dependencies.getGmailAttachment ?? getGmailAttachment)(googleFetch, accessToken, {
      ...args,
      maxBytes: FETCHED_FILE_MAX_BYTES,
    })
  } catch (error) {
    if (error instanceof GoogleResponseTooLargeError) throw tooLargeToSave(named?.sizeBytes ?? null)
    throw error
  }
  const part = named ?? listedPartOfSize(message.attachments, bytes.byteLength)

  const { attachment } = await fileServiceFor(context.prisma).store({
    attribution: attributionFromActorContext(context.actorContext),
    body: Readable.from(bytes),
    filename: part.filename,
    mime: part.mimeType || 'application/octet-stream',
    organizationId: context.channel.organizationId,
    uploaderId: credential.ownerUserId,
  })
  return {
    connectorUsage: {
      calls: 1,
      connectorType: 'storage',
      metadata: { attachmentId: attachment.id, source: 'worker.gmail_attachment_save' },
      operation: 'upload',
      target: 'attachment',
      unitType: 'bytes',
      units: Number(attachment.sizeBytes),
    },
    inputSummary: `messageId=${args.messageId}`,
    outputPreview: [
      `Saved ${attachment.filename} (${attachment.mime}, ${attachment.sizeBytes} bytes) from the mailbox.`,
      `attachment id=${attachment.id} — read it with attachment_read, or send it with send_message attachmentIds.`,
    ].join('\n'),
    toolName: 'gmail_attachment_save',
  }
}

export const runContactsSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ContactsSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await credentialFor(context, 'contacts.read', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const contacts = await searchGoogleContacts(
    googleFetch,
    credential.credential.accessToken,
    { query: args.query },
  )
  return {
    inputSummary: `query=${args.query}`,
    outputPreview: JSON.stringify(
      contacts.length > 0
        ? contacts
        : {
            contacts: [],
            note: 'No contact matched. Do not guess an address — ask the person '
              + 'for it.',
          },
    ),
    toolName: 'contacts_search',
  }
}

export const runCalendarEventRespondTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = RespondSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)
  const credential = await credentialFor(context, 'calendar.write', userId)
  recordGoogleRead(context, credential.ownerUserId)
  const event = await respondToEvent(
    googleFetch,
    credential.credential.accessToken,
    {
      ...args,
      // The account's own address decides which attendee row is ours; a caller
      // must not be able to answer on somebody else's behalf.
      selfEmail: credential.externalUserId,
    },
  )
  return {
    inputSummary: `eventId=${args.eventId} ${args.response}`,
    outputPreview: JSON.stringify({ id: event.id, title: event.title, response: args.response }),
    toolName: 'calendar_event_respond',
  }
}
