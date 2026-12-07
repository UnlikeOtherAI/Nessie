import {
  ImapError,
  ImapSession,
  listNormalizedMailboxFolders,
  normalizedMailboxFoldersFromSession,
  readMailboxMessageParts,
} from '@nessie/agent-mail'
import { ConnectedMailOrganiseInputSchema, DIRECT_DOCUMENT_READ_MAX_BYTES } from '@nessie/schemas'
import {
  listReachableMailboxes,
  mailboxDialOptions,
  openMailboxEndpoints,
  organiseConnectedMailThreads,
} from '@nessie/team-admin'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { FETCHED_FILE_MAX_BYTES } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireActingUserId, resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { parseAttachmentTextRange } from './attachment-text.js'
import { readDocumentBytesAsText } from './document-bytes-text.js'
import { saveMailAttachmentToFileOrDocs, SaveToDocsSchema } from './mail-attachment-save.js'
import { recordPrivateMailRead } from './mail-presentation-access.js'
import { admitMailboxMarkRead } from './mailbox-mark-read.js'
import { runAgainstMailbox, useMailbox } from './mailbox-tool-access.js'
import { resolveMailboxAccountId } from './mailbox-tools.js'

const AccountSelectSchema = z.object({
  accountId: z.string().uuid().optional(),
  connectionId: z.string().uuid().optional(),
}).strict()

const AttachmentReadSchema = AccountSelectSchema.extend({
  attachmentIndex: z.number().int().min(0).max(99),
  folder: z.string().trim().min(1).max(200).optional(),
  limit: z.number().int().positive().max(12_000).optional(),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  partId: z.string().trim().min(1).max(200).optional(),
  uid: z.number().int().positive(),
  uidValidity: z.number().int().min(1).max(0xffffffff).optional(),
}).strict()

const AttachmentSaveSchema = AccountSelectSchema.extend({
  attachmentIndex: z.number().int().min(0).max(99),
  folder: z.string().trim().min(1).max(200).optional(),
  partId: z.string().trim().min(1).max(200).optional(),
  saveToDocs: SaveToDocsSchema.optional(),
  uid: z.number().int().positive(),
  uidValidity: z.number().int().min(1).max(0xffffffff).optional(),
}).strict()

const UidSchema = z.number().int().min(1).max(0xffffffff)
const OrganiseSchema = AccountSelectSchema.extend({
  archive: z.boolean().optional(),
  flagged: z.boolean().optional(),
  folder: z.string().trim().min(1).max(200).optional(),
  markRead: z.boolean().optional(),
  moveToFolder: z.string().trim().min(1).max(200).optional(),
  threadIds: z.array(z.string().min(1).max(500)).min(1).max(100).optional(),
  trash: z.boolean().optional(),
  uidValidity: UidSchema.optional(),
  uids: z.array(UidSchema).min(1).max(50).optional(),
}).strict().superRefine((input, ctx) => {
  const hasUids = Boolean(input.uids?.length)
  const hasThreads = Boolean(input.threadIds?.length)
  if (!hasUids && !hasThreads) {
    ctx.addIssue({ code: 'custom', message: 'Provide either uids + uidValidity or threadIds.' })
  }
  if (hasUids && !input.uidValidity) {
    ctx.addIssue({ code: 'custom', message: 'UID organisation requires uidValidity from search/read.' })
  }
  if (hasThreads && !input.accountId && !input.connectionId) {
    ctx.addIssue({ code: 'custom', message: 'Thread-based mailbox organisation requires accountId.' })
  }
})

const encryptionSecret = () => resolveWorkerAtRestKeyRing()

/** List connected SMTP/IMAP mailboxes granted to this agent in team/personal scope. */
export const runMailboxAccountsListTool = async (
  context: BuiltinToolRuntimeContext,
): Promise<ToolExecutionResult> => {
  const teamId = resolveRunTeamId(context)
  const effectiveUserId = resolveEffectiveUserId(context)
  const reachable = await listReachableMailboxes(context.prisma, {
    agentId: context.agentId,
    effectiveUserId,
    organizationId: context.channel.organizationId,
    teamId,
  })
  for (const mailbox of reachable) {
    if (mailbox.basis.scopeType === 'user') recordPrivateMailRead(context, mailbox.basis.scopeId)
    else context.consumedSources?.add(mailbox.basis)
  }
  return {
    inputSummary: '',
    outputPreview: JSON.stringify({
      accounts: reachable.map((mailbox) => ({
        address: mailbox.connection.address,
        canCompose: mailbox.connection.status === 'active',
        canRead: mailbox.connection.status === 'active',
        canSend: mailbox.connection.status === 'active',
        id: mailbox.connection.id,
        label: mailbox.connection.label,
        scope: mailbox.scope === 'user' ? 'personal' : 'shared',
        source: 'mailbox',
        status: mailbox.connection.status,
      })),
    }),
    toolName: 'mailbox_accounts_list',
  }
}

/** List normalized IMAP folders and unread counts for an entitled mailbox. */
export const runMailboxFoldersListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AccountSelectSchema.parse(input)
  const mailbox = await useMailbox(context, resolveMailboxAccountId(args))
  const endpoints = await openMailboxEndpoints(
    context.prisma,
    mailbox,
    context.atRestEncryptionKeyRing ?? encryptionSecret(),
  )
  const folders = await runAgainstMailbox(context, mailbox, () =>
    listNormalizedMailboxFolders(endpoints, mailboxDialOptions()))
  return {
    connectorUsage: {
      calls: 1,
      connectorType: 'email',
      operation: 'folders_list',
      target: mailbox.connection.address,
      unitType: 'folders',
      units: folders.length,
    },
    inputSummary: `accountId=${mailbox.connection.id}`,
    outputPreview: JSON.stringify({ accountId: mailbox.connection.id, address: mailbox.connection.address, folders }),
    toolName: 'mailbox_folders_list',
  }
}

/** Extract bounded UTF-8, Office, or PDF text from an IMAP attachment without storing bytes. */
export const runMailboxAttachmentReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AttachmentReadSchema.parse(input)
  const mailbox = await useMailbox(context, resolveMailboxAccountId(args))
  const endpoints = await openMailboxEndpoints(
    context.prisma,
    mailbox,
    context.atRestEncryptionKeyRing ?? encryptionSecret(),
  )
  const range = parseAttachmentTextRange({ limit: args.limit, offset: args.offset })
  const parts = await runAgainstMailbox(context, mailbox, () =>
    readMailboxMessageParts(endpoints, {
      folder: args.folder,
      indexes: [args.attachmentIndex],
      maxBytes: DIRECT_DOCUMENT_READ_MAX_BYTES,
      ...(args.partId ? { partId: args.partId } : {}),
      uid: args.uid,
      uidValidity: args.uidValidity ?? null,
    }, mailboxDialOptions()))
  const part = parts?.[0]
  if (!part || part.status === 'missing') {
    throw new Error('Attachment not found on that message.')
  }
  if (part.status === 'too_large') {
    throw new Error(
      `That attachment exceeds ${DIRECT_DOCUMENT_READ_MAX_BYTES} bytes. Save it with mailbox_attachment_save first.`,
    )
  }
  const filename = part.filename || `attachment-${args.attachmentIndex + 1}`
  const lines = await readDocumentBytesAsText(context, {
    bytes: part.content,
    filename,
    mime: part.contentType,
  }, range)
  return {
    connectorUsage: {
      calls: 1,
      connectorType: 'email',
      operation: 'attachment_read',
      target: mailbox.connection.address,
      unitType: 'bytes',
      units: part.content.byteLength,
    },
    inputSummary: `uid=${args.uid} attachmentIndex=${args.attachmentIndex}`,
    outputPreview: [
      `filename=${filename}`,
      `contentType=${part.contentType}`,
      `sizeBytes=${part.content.byteLength}`,
      ...lines,
    ].join('\n'),
    toolName: 'mailbox_attachment_read',
  }
}

/** Save an IMAP attachment (up to 25 MiB) into FileService or an entitled Documents space. */
export const runMailboxAttachmentSaveTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AttachmentSaveSchema.parse(input)
  const mailbox = await useMailbox(context, resolveMailboxAccountId(args))
  const endpoints = await openMailboxEndpoints(
    context.prisma,
    mailbox,
    context.atRestEncryptionKeyRing ?? encryptionSecret(),
  )
  const parts = await runAgainstMailbox(context, mailbox, () =>
    readMailboxMessageParts(endpoints, {
      folder: args.folder,
      indexes: [args.attachmentIndex],
      maxBytes: FETCHED_FILE_MAX_BYTES,
      ...(args.partId ? { partId: args.partId } : {}),
      uid: args.uid,
      uidValidity: args.uidValidity ?? null,
    }, mailboxDialOptions()))
  const part = parts?.[0]
  if (!part || part.status === 'missing') {
    throw new Error('Attachment not found on that message.')
  }
  if (part.status === 'too_large') {
    throw new Error(`That attachment is larger than ${FETCHED_FILE_MAX_BYTES} bytes, so nothing was saved.`)
  }
  const ownerUserId = mailbox.connection.ownerUserId
    ?? mailbox.connection.createdByUserId
    ?? resolveEffectiveUserId(context)
    ?? requireActingUserId(context)
  return saveMailAttachmentToFileOrDocs(context, {
    bytes: part.content,
    contentType: part.contentType,
    filename: part.filename || `attachment-${args.attachmentIndex + 1}`,
    inputSummary: `uid=${args.uid} attachmentIndex=${args.attachmentIndex}`,
    isPersonalMail: mailbox.basis.scopeType === 'user',
    ownerUserId,
    saveToDocs: args.saveToDocs,
    sourceTag: 'worker.mailbox_attachment_save',
    toolName: 'mailbox_attachment_save',
  })
}

const deleteImapUids = async (session: ImapSession, uids: number[], uidPlus: boolean): Promise<void> => {
  const uidSet = uids.join(',')
  await session.run([`UID STORE ${uidSet} +FLAGS.SILENT (\\Deleted)`])
  if (uidPlus) {
    await session.run([`UID EXPUNGE ${uidSet}`])
    return
  }
  const ours = new Set(uids)
  if ((await session.searchUids(['DELETED'])).every((uid) => ours.has(uid))) {
    await session.run(['EXPUNGE'])
  }
}

/** Organise IMAP messages (flags, archive, trash, move) fenced by UIDVALIDITY. */
export const runMailboxOrganiseTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = OrganiseSchema.parse(input)
  const mailbox = await useMailbox(context, resolveMailboxAccountId(args))

  if (args.threadIds?.length) {
    const userId = requireActingUserId(context)
    const actions: Array<{ action: z.infer<typeof ConnectedMailOrganiseInputSchema>['action']; targetFolder?: string }> = []
    if (args.markRead !== undefined) actions.push({ action: args.markRead ? 'mark_read' : 'mark_unread' })
    if (args.flagged !== undefined) actions.push({ action: args.flagged ? 'flag' : 'unflag' })
    if (args.moveToFolder) actions.push({ action: 'move', targetFolder: args.moveToFolder })
    else if (args.archive) actions.push({ action: 'archive' })
    else if (args.trash) actions.push({ action: 'trash' })
    if (actions.length === 0) throw new Error('Specify at least one mailbox organisation change.')

    const results = []
    for (const item of actions) {
      results.push(await organiseConnectedMailThreads(context.prisma, {
        gmailAgentId: context.agentId,
        organizationId: context.channel.organizationId,
        teamId: resolveRunTeamId(context),
        userId,
      }, {
        accountId: mailbox.connection.id,
        action: item.action,
        ...(args.folder ? { folder: args.folder } : {}),
        source: 'mailbox',
        ...(item.targetFolder ? { targetFolder: item.targetFolder } : {}),
        threadIds: args.threadIds,
        ...(args.uidValidity !== undefined ? { uidValidity: args.uidValidity } : {}),
      }, {
        encryptionSecret: context.atRestEncryptionKeyRing ?? encryptionSecret(),
      }))
    }
    return {
      connectorUsage: {
        calls: results.length,
        connectorType: 'email',
        operation: 'organise',
        target: mailbox.connection.address,
        unitType: 'threads',
        units: args.threadIds.length,
      },
      inputSummary: `threadIds=${args.threadIds.length}`,
      outputPreview: JSON.stringify({ accountId: mailbox.connection.id, results }),
      toolName: 'mailbox_organise',
    }
  }

  const uids = args.uids!
  const uidValidity = args.uidValidity!
  if (
    args.markRead === undefined
    && args.flagged === undefined
    && args.archive !== true
    && args.trash !== true
    && !args.moveToFolder
  ) {
    throw new Error('Specify at least one change: markRead, flagged, archive, trash, or moveToFolder.')
  }

  const endpoints = await openMailboxEndpoints(
    context.prisma,
    mailbox,
    context.atRestEncryptionKeyRing ?? encryptionSecret(),
  )
  const outcome = await runAgainstMailbox(context, mailbox, async () => {
    const session = await ImapSession.open(
      endpoints.imap,
      { username: endpoints.username, password: endpoints.password },
      mailboxDialOptions(),
    )
    try {
      const folder = args.folder?.trim() || 'INBOX'
      const selected = await session.selectFolder(folder)
      if (selected.uidValidity !== uidValidity) {
        throw new ImapError('The mailbox UIDVALIDITY changed. Search/read again before organising.', 'protocol')
      }
      const uidSet = uids.join(',')
      const found = new Set(await session.searchUids([`UID ${uidSet}`]))
      if (found.size !== uids.length || uids.some((uid) => !found.has(uid))) {
        throw new ImapError('One of those message UIDs no longer exists. Nothing was changed.', 'not_found')
      }

      const moveIntent = args.moveToFolder ? 'move' : args.archive ? 'archive' : args.trash ? 'trash' : null
      let destination: string | null = null
      let deleteInstead = false
      if (moveIntent) {
        const folders = await normalizedMailboxFoldersFromSession(session, { counts: false })
        if (moveIntent === 'trash') {
          destination = folders.find((candidate) => candidate.role === 'trash')?.id ?? null
          if (!destination) deleteInstead = true
        } else if (moveIntent === 'archive') {
          const target = folders.find((candidate) => candidate.role === 'archive')
          if (!target) throw new Error('This mailbox has no Archive folder.')
          destination = target.id
        } else {
          const target = folders.find((candidate) =>
            (candidate.id === args.moveToFolder || candidate.name === args.moveToFolder) && candidate.selectable)
          if (!target) throw new Error(`Folder not found: ${args.moveToFolder}`)
          destination = target.id
        }
      }
      const capabilities = moveIntent ? await session.capabilities() : new Set<string>()
      const uidPlus = capabilities.has('UIDPLUS')
      const supportsMove = capabilities.has('MOVE')

      await admitMailboxMarkRead(context, mailbox, async () => {
        if (args.markRead !== undefined) {
          await session.run([`UID STORE ${uidSet} ${args.markRead ? '+FLAGS.SILENT' : '-FLAGS.SILENT'} (\\Seen)`])
        }
        if (args.flagged !== undefined) {
          await session.run([`UID STORE ${uidSet} ${args.flagged ? '+FLAGS.SILENT' : '-FLAGS.SILENT'} (\\Flagged)`])
        }
        if (deleteInstead) {
          await deleteImapUids(session, uids, uidPlus)
        } else if (destination && destination !== folder) {
          if (supportsMove) {
            await session.run([`UID MOVE ${uidSet} `, { literal: destination }])
          } else {
            await session.run([`UID COPY ${uidSet} `, { literal: destination }])
            await deleteImapUids(session, uids, uidPlus)
          }
        }
      })

      return {
        archived: args.archive === true,
        destinationFolder: destination,
        flagged: args.flagged,
        folder,
        markRead: args.markRead,
        trashed: args.trash === true,
        uidValidity,
        uids,
      }
    } finally {
      session.close()
    }
  })

  return {
    connectorUsage: {
      calls: 1,
      connectorType: 'email',
      operation: 'organise',
      target: mailbox.connection.address,
      unitType: 'messages',
      units: uids.length,
    },
    inputSummary: `folder=${args.folder || 'INBOX'}; uids=${uids.join(',')}`,
    outputPreview: JSON.stringify(outcome),
    toolName: 'mailbox_organise',
  }
}
