import { randomUUID } from 'node:crypto'
import { emailPictureAuthorityForPerson } from '@nessie/dashboard'
import {
  replyThreadHeaders,
  reviewUrlForMailPresentation,
  type AuthorizedActionContext,
  type ConnectedMailForwardedAttachment,
} from '@nessie/schemas'
import {
  composeDraftForUser,
  composeMicrosoftDraftForUser,
  ConnectedMailError,
  discardDraftForUser,
  discardMicrosoftDraftForUser,
  getMicrosoftDraftForUser,
  readDraftForUser,
  renderEmailBody,
  sendConnectedMailboxMail,
  sendDraftForUser,
  sendMicrosoftDraftForUser,
  undoHeldMailboxSend,
  undoHeldMicrosoftSend,
  undoHeldSend,
  updateDraftForUser,
  updateMicrosoftDraftForUser,
  type Actor,
  type ConnectedMailDeps,
  type ConnectedMailSendDeps,
} from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'
import { emitAuditEvent } from '../services/audit.js'
import { publishMailSendSettled } from '../services/connected-mail-summary-cache.js'
import { createApiEmailDocumentLinks, prepareActorEmailMedia } from '../services/email-media.js'
import { loadMailSendFiles } from '../services/mail-send-files.js'
import type { GrantedMailbox } from '../services/mcp-agent/mailbox-grants.js'

const resolveUndoWindowMs = (): number => {
  const configured = Number(process.env.NESSIE_GMAIL_UNDO_WINDOW_MS ?? 15_000)
  return Number.isFinite(configured) && configured > 0 ? configured : 15_000
}

export type McpMailComposePayload = {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  body: string
  format?: 'markdown' | 'plain' | 'rich'
  inReplyTo?: string
  /** The answered message's whole chain, as its senders spelled it. */
  references?: string[]
  replyAll?: boolean
  providerThreadId?: string
  includeSignature?: boolean
  idempotencyKey?: string
  attachmentIds?: string[]
  documentIds?: string[]
  forwardedAttachments?: ConnectedMailForwardedAttachment[]
  retainedAttachmentFingerprints?: string[]
}

export type McpMailSendInput =
  | { draftId: string; expectedFingerprint?: string }
  | ({ draftId?: undefined } & McpMailComposePayload)

const toRichOrPlain = (body: string, format: 'markdown' | 'plain' | 'rich' = 'markdown') => {
  if (format === 'rich') return { body, format: 'rich' as const }
  if (format === 'plain') return { body, format: 'plain' as const }
  const rendered = renderEmailBody(body, 'markdown', false)
  return rendered.html
    ? { body: rendered.html, format: 'rich' as const }
    : { body: rendered.text, format: 'plain' as const }
}

const formatAttachments = async (
  deps: RouteDeps,
  context: AuthorizedActionContext,
  actor: Actor,
  payload: McpMailComposePayload,
  serviceDeps: ConnectedMailDeps,
) => {
  const files = await loadMailSendFiles(deps, context, {
    attachmentIds: payload.attachmentIds,
    documentIds: payload.documentIds,
    forwardedAttachments: payload.forwardedAttachments,
    mailActor: actor,
    serviceDeps,
  })
  return {
    providerFiles: files.map(file => ({ filename: file.filename, mimeType: file.mime, content: file.bytes })),
    smtpFiles: files.map(file => ({ filename: file.filename, contentType: file.mime, content: file.bytes })),
  }
}

export const createMailComposeActions = (
  deps: RouteDeps,
  context: AuthorizedActionContext,
  actor: Actor,
  readDeps: (signal: AbortSignal) => ConnectedMailSendDeps,
  resolveUrl: (path: string) => Promise<string | undefined>,
) => {
  const undoUrlFor = async (account: GrantedMailbox, actionId: string) =>
    resolveUrl(`/api/v1/comms/mail/accounts/${account.source}/${encodeURIComponent(account.accountId)}`
      + `/send-actions/${encodeURIComponent(actionId)}/undo`)

  const composeReviewUrl = (account: GrantedMailbox, draftId: string) =>
    resolveUrl(reviewUrlForMailPresentation({
      source: account.source, accountId: account.accountId, mode: 'compose', draftId,
    }))

  return {
    async createDraft(account: GrantedMailbox, input: McpMailComposePayload, signal: AbortSignal) {
      if (account.source === 'mailbox') throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
      const serviceDeps = readDeps(signal)
      const { providerFiles } = await formatAttachments(deps, context, actor, input, serviceDeps)
      const rendered = toRichOrPlain(input.body, input.format)
      const idempotencyKey = input.idempotencyKey ?? randomUUID()
      const baseMessage = {
        attachments: providerFiles,
        bcc: input.bcc,
        body: rendered.body,
        cc: input.cc,
        format: rendered.format,
        inReplyTo: input.inReplyTo,
        subject: input.subject,
        to: input.to,
      }
      const action = account.source === 'microsoft'
        ? await composeMicrosoftDraftForUser(deps.prisma, {
            connectionId: account.accountId,
            includeSignature: input.includeSignature,
            message: { ...baseMessage, ...(input.replyAll !== undefined ? { replyAll: input.replyAll } : {}) },
            organizationId: actor.organizationId,
            teamId: actor.teamId,
            idempotencyKey,
            providerThreadId: input.providerThreadId,
            userId: actor.userId,
          }, serviceDeps)
        : await composeDraftForUser(deps.prisma, {
            connectionId: account.accountId,
            signatureAuthor: { kind: 'person', include: input.includeSignature },
            message: { ...baseMessage, ...replyThreadHeaders(input) },
            organizationId: actor.organizationId,
            teamId: actor.teamId,
            idempotencyKey,
            providerThreadId: input.providerThreadId,
            userId: actor.userId,
          }, serviceDeps)
      return {
        draftId: action.id,
        revision: action.revision,
        contentFingerprint: action.contentFingerprint,
        reviewUrl: await composeReviewUrl(account, action.id),
      }
    },

    async updateDraft(account: GrantedMailbox, draftId: string, input: McpMailComposePayload, signal: AbortSignal) {
      if (account.source === 'mailbox') throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
      const serviceDeps = readDeps(signal)
      const { providerFiles } = await formatAttachments(deps, context, actor, input, serviceDeps)
      const rendered = toRichOrPlain(input.body, input.format)
      const baseMessage = {
        attachments: providerFiles,
        bcc: input.bcc,
        body: rendered.body,
        cc: input.cc,
        format: rendered.format,
        inReplyTo: input.inReplyTo,
        subject: input.subject,
        to: input.to,
      }
      const action = account.source === 'microsoft'
        ? await updateMicrosoftDraftForUser(deps.prisma, {
            connectionId: account.accountId,
            draftActionId: draftId,
            // Graph replaces the whole attachment list when one is supplied.
            message: {
              ...baseMessage,
              attachments: input.attachmentIds || input.documentIds || input.forwardedAttachments
                ? providerFiles : undefined,
            },
            organizationId: actor.organizationId,
            teamId: actor.teamId,
            userId: actor.userId,
          }, serviceDeps)
        : await updateDraftForUser(deps.prisma, {
            connectionId: account.accountId,
            draftActionId: draftId,
            retainedAttachmentFingerprints: input.retainedAttachmentFingerprints,
            message: { ...baseMessage, ...replyThreadHeaders(input) },
            organizationId: actor.organizationId,
            teamId: actor.teamId,
            userId: actor.userId,
          }, serviceDeps)
      return {
        draftId: action.id,
        revision: action.revision,
        contentFingerprint: action.contentFingerprint,
        reviewUrl: await composeReviewUrl(account, action.id),
      }
    },

    async listDrafts(grants: readonly GrantedMailbox[], mailboxFilter?: string) {
      const selected = grants.filter(
        grant => grant.source !== 'mailbox' && (!mailboxFilter || grant.grantId === mailboxFilter),
      )
      const gmailIds = selected.filter(g => g.source === 'gmail').map(g => g.accountId)
      const msIds = selected.filter(g => g.source === 'microsoft').map(g => g.accountId)
      const byConn = new Map(selected.map(g => [g.accountId, g]))
      const draftWhere = (ids: string[]) => ({
        where: {
          organizationId: actor.organizationId,
          ownerUserId: actor.userId,
          connectionId: { in: ids },
          state: { in: ['draft', 'sending'] as ('draft' | 'sending')[] },
        },
        orderBy: { updatedAt: 'desc' as const },
        take: 50,
        select: {
          id: true, connectionId: true, state: true, revision: true,
          contentFingerprint: true, sendAfter: true, updatedAt: true,
        },
      })
      const [gmailRows, msRows] = await Promise.all([
        gmailIds.length ? deps.prisma.gmailDraftAction.findMany(draftWhere(gmailIds)) : [],
        msIds.length ? deps.prisma.microsoftDraftAction.findMany(draftWhere(msIds)) : [],
      ])
      const drafts = await Promise.all([...gmailRows, ...msRows].map(async row => {
        const grant = byConn.get(row.connectionId)!
        return {
          draftId: row.id,
          mailboxId: grant.grantId,
          provider: grant.source,
          state: row.state,
          revision: row.revision,
          contentFingerprint: row.contentFingerprint,
          sendAfter: row.sendAfter?.toISOString() ?? null,
          updatedAt: row.updatedAt.toISOString(),
          reviewUrl: await composeReviewUrl(grant, row.id),
        }
      }))
      return drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 50)
    },

    async getDraft(account: GrantedMailbox, draftId: string, signal: AbortSignal) {
      if (account.source === 'mailbox') throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
      const serviceDeps = readDeps(signal)
      const draft = account.source === 'microsoft'
        ? await getMicrosoftDraftForUser(deps.prisma, {
            organizationId: actor.organizationId, teamId: actor.teamId, userId: actor.userId, draftActionId: draftId,
          }, serviceDeps)
        : await readDraftForUser(deps.prisma, {
            organizationId: actor.organizationId, teamId: actor.teamId, userId: actor.userId, draftActionId: draftId,
          }, serviceDeps)
      if (draft.action.connectionId !== account.accountId) throw new ConnectedMailError('NOT_FOUND')
      return { draft, reviewUrl: await composeReviewUrl(account, draft.action.id) }
    },

    async discardDraft(account: GrantedMailbox, draftId: string, signal: AbortSignal) {
      if (account.source === 'mailbox') throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
      const where = { id: draftId, organizationId: actor.organizationId, ownerUserId: actor.userId }
      const existing = account.source === 'microsoft'
        ? await deps.prisma.microsoftDraftAction.findFirst({ where, select: { connectionId: true } })
        : await deps.prisma.gmailDraftAction.findFirst({ where, select: { connectionId: true } })
      if (!existing || existing.connectionId !== account.accountId) throw new ConnectedMailError('NOT_FOUND')
      const serviceDeps = readDeps(signal)
      const action = account.source === 'microsoft'
        ? await discardMicrosoftDraftForUser(deps.prisma, {
            organizationId: actor.organizationId, userId: actor.userId, draftActionId: draftId,
          }, serviceDeps)
        : await discardDraftForUser(deps.prisma, {
            organizationId: actor.organizationId, userId: actor.userId, draftActionId: draftId,
          }, serviceDeps)
      return { draftId: action.id, state: action.state }
    },

    async send(account: GrantedMailbox, input: McpMailSendInput, signal: AbortSignal) {
      const serviceDeps = readDeps(signal)
      const holdMs = resolveUndoWindowMs()
      if (account.source === 'mailbox') {
        if ('draftId' in input && input.draftId) throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
        const payload = input as McpMailComposePayload
        const { smtpFiles } = await formatAttachments(deps, context, actor, payload, serviceDeps)
        const result = await sendConnectedMailboxMail(
          deps.prisma, actor, account.accountId,
          {
            idempotencyKey: payload.idempotencyKey ?? randomUUID(),
            to: payload.to,
            cc: payload.cc,
            bcc: payload.bcc,
            subject: payload.subject,
            body: payload.body,
            format: payload.format === 'rich' ? 'rich' : 'plain',
            inReplyTo: payload.inReplyTo,
            references: payload.references,
            includeSignature: payload.includeSignature,
            holdMs,
          },
          {
            ...serviceDeps,
            emailDocumentLinks: createApiEmailDocumentLinks(),
            emailMediaAuthority: emailPictureAuthorityForPerson(deps.prisma, context, actor.teamId),
          },
          undefined, smtpFiles,
          () => prepareActorEmailMedia(
            { ...deps, publicAssetUrl: deps.config?.storage?.publicAssetUrl },
            context,
            payload.body,
          ),
        )
        if (result.status === 'sent' && !result.replayed) {
          await emitAuditEvent(deps.prisma, {
            action: 'email.sent',
            actorContext: context,
            outcome: 'success',
            resourceId: result.actionId,
            resourceType: 'mailbox_send_action',
            metadata: { source: account.source, status: result.status, via: 'mcp', holdMs },
          })
          await publishMailSendSettled(deps, actor, {
            actionId: result.actionId, accountId: account.accountId, source: account.source, status: 'sent',
          })
        } else if (result.status === 'held' && !result.replayed) {
          await emitAuditEvent(deps.prisma, {
            action: 'gmail.draft.held',
            actorContext: context,
            outcome: 'success',
            resourceId: result.actionId,
            resourceType: 'mailbox_send_action',
            metadata: { source: account.source, status: result.status, via: 'mcp', holdMs },
          })
        }
        if (result.status === 'sent') {
          return { status: 'sent' as const, actionId: result.actionId, messageId: result.messageId }
        }
        if (result.status === 'held') {
          return {
            status: 'held' as const,
            actionId: result.actionId,
            ...(result.sendAfter ? { sendAfter: result.sendAfter.toISOString() } : {}),
            undoUrl: await undoUrlFor(account, result.actionId),
          }
        }
        return {
          status: result.status,
          actionId: result.actionId,
          messageId: result.messageId,
        }
      }

      let draftActionId: string
      let expectedFingerprint: string | undefined
      if ('draftId' in input && input.draftId) {
        draftActionId = input.draftId
        expectedFingerprint = input.expectedFingerprint
        const where = { id: draftActionId, organizationId: actor.organizationId, ownerUserId: actor.userId }
        const row = account.source === 'microsoft'
          ? await deps.prisma.microsoftDraftAction.findFirst({ where, select: { connectionId: true } })
          : await deps.prisma.gmailDraftAction.findFirst({ where, select: { connectionId: true } })
        if (!row || row.connectionId !== account.accountId) throw new ConnectedMailError('NOT_FOUND')
      } else {
        const created = await this.createDraft(account, input as McpMailComposePayload, signal)
        draftActionId = created.draftId
        expectedFingerprint = created.contentFingerprint
      }

      const sendInput = {
        connectionId: account.accountId,
        draftActionId,
        expectedFingerprint,
        holdMs,
        organizationId: actor.organizationId,
        teamId: actor.teamId,
        userId: actor.userId,
      }
      const result = account.source === 'microsoft'
        ? await sendMicrosoftDraftForUser(deps.prisma, sendInput, serviceDeps)
        : await sendDraftForUser(deps.prisma, sendInput, serviceDeps)

      await emitAuditEvent(deps.prisma, {
        action: result.status === 'held' ? 'gmail.draft.held' : 'email.sent',
        actorContext: context,
        outcome: 'success',
        resourceId: result.action.id,
        resourceType: account.source === 'microsoft' ? 'microsoft_draft_action' : 'gmail_draft_action',
        metadata: { source: account.source, status: result.status, via: 'mcp', holdMs },
      })
      if (result.status === 'sent') {
        await publishMailSendSettled(deps, actor, {
          actionId: result.action.id, accountId: account.accountId, source: account.source, status: 'sent',
        })
        return { status: 'sent' as const, actionId: result.action.id, sentMessageId: result.sentMessageId }
      }
      return {
        status: 'held' as const,
        actionId: result.action.id,
        sendAfter: result.sendAfter.toISOString(),
        undoUrl: await undoUrlFor(account, result.action.id),
        reviewUrl: await composeReviewUrl(account, result.action.id),
      }
    },

    async undoSend(account: GrantedMailbox, actionId: string) {
      let state: string
      if (account.source === 'gmail') {
        const result = await undoHeldSend(deps.prisma, {
          organizationId: actor.organizationId, userId: actor.userId, draftActionId: actionId,
        })
        state = result.state
      } else if (account.source === 'microsoft') {
        const result = await undoHeldMicrosoftSend(deps.prisma, {
          organizationId: actor.organizationId, userId: actor.userId, draftActionId: actionId,
        })
        state = result.state
      } else {
        const result = await undoHeldMailboxSend(deps.prisma, {
          organizationId: actor.organizationId, userId: actor.userId, connectionId: account.accountId, actionId,
        })
        state = result.state
      }
      await emitAuditEvent(deps.prisma, {
        action: 'gmail.draft.undone',
        actorContext: context,
        outcome: 'success',
        resourceId: actionId,
        resourceType: account.source === 'mailbox'
          ? 'mailbox_send_action'
          : account.source === 'microsoft' ? 'microsoft_draft_action' : 'gmail_draft_action',
        metadata: { source: account.source, status: 'cancelled', via: 'mcp' },
      })
      await publishMailSendSettled(deps, actor, {
        actionId, accountId: account.accountId, source: account.source, status: 'cancelled',
      })
      return { status: 'cancelled' as const, state, actionId }
    },
  }
}
