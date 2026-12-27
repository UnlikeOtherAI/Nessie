import { routeParams } from '../lib/request-input.js'
import { emailPictureAuthorityForAgent } from '@nessie/dashboard'
import { describeEmailMediaRefusals, EmailMediaError } from '@nessie/team-admin/email-media'
import { findActiveEmailDocumentLinks } from '@nessie/team-admin/document-public-links'
import { emailDraftPreviewHtml } from '../services/email-draft-preview-html.js'
import { createHash } from 'node:crypto'
import { FrozenHostedEmailArgsSchema, FrozenMailboxSignedBodySchema, isAdminActor,
  type CommsMessageAttachment } from '@nessie/schemas'
import { hashJsonValue } from '@nessie/runtime'
import { signaturePersonName, signOutgoingMail } from '@nessie/team-admin'
import { readableMailboxForAgent } from '../services/agent-mailbox.js'
import { loadMailSendFiles } from '../services/mail-send-files.js'
import { registerAgentEmailSubscriberPreviewRoutes } from './agent-email-subscriber-preview.js'

import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

/**
 * The full email an approver is being asked to authorize.
 *
 * The generic tool gate shows `summarizeToolInput`'s 200-character redacted
 * line, which is not informed consent for recipients, blind copies, subject and
 * body. The frozen arguments already live server-side in
 * `ApprovalRequest.resumeState` — the same copy the argument hash is computed
 * over — so this route renders exactly what will be sent if the person says
 * yes, and nothing that is not covered by that hash.
 *
 * Owner-gated *and* pinned: when the approval names a required approver, only
 * that person may read the draft. A send acting as somebody's agent is theirs
 * to judge.
 */

const ResumeStateSchema = z.object({
  args: z.object({
    bcc: z.array(z.string()).optional(),
    cc: z.array(z.string()).optional(),
    subject: z.string().optional(),
    text: z.string(),
    to: z.array(z.string()).optional(),
  }),
  signedMail: FrozenMailboxSignedBodySchema.optional(),
})

const GmailResumeStateSchema = z.object({
  args: z.object({
    connectionId: z.string().uuid(),
    draftId: z.string().uuid(),
    expectedFingerprint: z.string().min(1),
    reviewed: z.object({
      bcc: z.array(z.string()),
      body: z.string(),
      cc: z.array(z.string()),
      subject: z.string(),
      to: z.array(z.string()),
    }).strict(),
  }).strict(),
})

const privateNoStore = (reply: { header: (name: string, value: string) => unknown }): void => {
  reply.header('Cache-Control', 'private, no-store')
}

const sendDraftPreview = (
  reply: { send: (payload: unknown) => unknown },
  input: {
    approvalId: string
    attachments?: CommsMessageAttachment[]
    bcc: string[]
    cc: string[]
    expiresAt: Date
    html?: string
    externalDisclosureSources: string[]
    mailboxAddress: string
    status: string
    subject: string
    text: string
    to: string[]
  },
) => reply.send(createApiResponse({
  approvalId: input.approvalId,
  ...(input.attachments ? { attachments: input.attachments } : {}),
  bcc: input.bcc,
  cc: input.cc,
  expiresAt: input.expiresAt.toISOString(),
  ...(input.html ? { html: input.html } : {}),
  externalDisclosureSources: input.externalDisclosureSources,
  mailboxAddress: input.mailboxAddress,
  status: input.status,
  subject: input.subject,
  text: input.text,
  to: input.to,
}))

export const registerAgentEmailDraftRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  // The email an agent sends its subscribers, shown to the person who must approve it.
  registerAgentEmailSubscriberPreviewRoutes(app, deps)

  app.get('/api/v1/comms/agent-email/approvals/:approvalId/draft', async (request, reply) => {
    privateNoStore(reply)
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (actorContext.actor.actorType !== 'user' || actorContext.actionContext.agentCredentialId) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    }
    const { approvalId } = routeParams(request.params, 'approvalId')

    const approval = await prisma.approvalRequest.findFirst({
      select: {
        agentId: true,
        argsHash: true,
        context: true,
        expiresAt: true,
        id: true,
        requiredApproverUserId: true,
        resumeState: true,
        status: true,
        toolName: true,
      },
      where: {
        expiresAt: { gt: new Date() },
        id: approvalId,
        organizationId: actorContext.tenant.organizationId,
        status: 'pending',
        toolName: 'email_send',
      },
    })
    if (!approval) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    }
    const mailbox = approval.agentId ? await readableMailboxForAgent(prisma, {
      agentId: approval.agentId, organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId ?? null, userId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
    }, { actorContext, assuranceResolver: deps.uoaAssuranceResolver }) : null
    if (!mailbox) return sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')

    const isOrganizationAdmin = isAdminActor(actorContext)
    const isPinnedApprover = approval.requiredApproverUserId === actorContext.actor.actorId
    // A pinned approval is that person's alone; an unpinned one falls back to
    // the owner role, which is what the gate itself does.
    if (approval.requiredApproverUserId ? !isPinnedApprover : !isOrganizationAdmin) {
      // Indistinguishable from absent: an approval id is a global UUID.
      return sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    }

    const parsed = z.object({ args: FrozenHostedEmailArgsSchema }).safeParse(approval.resumeState)
    if (!parsed.success || hashJsonValue(parsed.data.args) !== approval.argsHash) {
      return sendApiError(reply, 409, 'INVALID_RESUME_STATE', 'This draft can no longer be read.')
    }

    const contextRecord = (approval.context ?? {}) as Record<string, unknown>
    const externalSources = Array.isArray(contextRecord.externalDisclosureSources)
      ? (contextRecord.externalDisclosureSources as string[])
      : []
    const draft = parsed.data.args
    const binding = draft.frozenEmailSend
    const personalDraft = binding.scope === 'external_draft'
    if (binding.mailboxId !== mailbox.id || (personalDraft
      && (binding.principalUserId !== actorContext.actor.actorId
        || mailbox.principalUserId !== binding.principalUserId
        || approval.requiredApproverUserId !== binding.principalUserId))) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    }
    let attachments: CommsMessageAttachment[] | undefined
    if (draft.attachmentIds?.length || binding.attachments?.length) {
      try {
        const loaded = await loadMailSendFiles(deps, actorContext, draft.attachmentIds)
        const frozenFiles = binding.attachments ?? []
        if (loaded.length !== frozenFiles.length || loaded.some((file, index) => {
          const expected = frozenFiles[index]
          return !expected || file.id !== expected.sourceId || file.filename !== expected.filename
            || file.mime !== expected.mime || createHash('sha256').update(file.bytes).digest('hex') !== expected.digest
        })) throw new Error('Frozen email attachments changed.')
        attachments = loaded.map(file => ({ kind: 'file', id: file.id, name: file.filename,
          contentType: file.mime, sizeBytes: String(file.bytes.length), downloadUrl: `/api/attachments/${file.id}`,
          thumbnailUrl: null, width: null, height: null, fetch: null }))
      } catch {
        return sendApiError(reply, 409, 'INVALID_RESUME_STATE', 'This draft can no longer be read.')
      }
    }
    // The preview and send share the exact server-frozen recipients and body.
    // Arrival of a later email cannot change what the person authorizes.
    const preview = await emailDraftPreviewHtml(deps, actorContext.tenant.organizationId, draft)
    if (preview.mediaRefusal) return sendApiError(reply, 409, 'EMAIL_MEDIA_REFUSED', preview.mediaRefusal)
    return sendDraftPreview(reply, {
      approvalId: approval.id, attachments, bcc: draft.bcc, cc: draft.cc, expiresAt: approval.expiresAt,
      html: preview.html,
      externalDisclosureSources: externalSources, mailboxAddress: mailbox.address,
      status: approval.status, subject: draft.subject, text: parsed.data.args.text, to: draft.to,
    })
  })

  app.get('/api/v1/comms/mailbox-connections/approvals/:approvalId/draft', async (request, reply) => {
    privateNoStore(reply)
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { approvalId } = routeParams(request.params, 'approvalId')

    const approval = await prisma.approvalRequest.findFirst({
      select: {
        agentId: true,
        channelId: true,
        teamId: true,
        context: true,
        expiresAt: true,
        id: true,
        requiredApproverUserId: true,
        resumeState: true,
        status: true,
      },
      where: {
        expiresAt: { gt: new Date() },
        id: approvalId,
        organizationId: actorContext.tenant.organizationId,
        status: 'pending',
        toolName: 'mailbox_send',
      },
    })
    if (!approval || approval.requiredApproverUserId !== actorContext.actor.actorId) {
      // A mailbox-send approval is always pinned. Do not disclose whether a
      // guessed UUID exists to an owner or a public-channel member.
      return sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    }

    const parsed = ResumeStateSchema.safeParse(approval.resumeState)
    if (!parsed.success) {
      return sendApiError(reply, 409, 'INVALID_RESUME_STATE', 'This draft can no longer be read.')
    }

    const contextRecord = (approval.context ?? {}) as Record<string, unknown>
    const connectionId = contextRecord.mailboxConnectionId
    if (typeof connectionId !== 'string') {
      return sendApiError(reply, 409, 'INVALID_RESUME_STATE', 'This mailbox is no longer available.')
    }
    const mailbox = await prisma.mailboxConnection.findFirst({
      select: { address: true },
      where: { id: connectionId, organizationId: actorContext.tenant.organizationId },
    })
    if (!mailbox) {
      return sendApiError(reply, 409, 'INVALID_RESUME_STATE', 'This mailbox is no longer available.')
    }

    const externalSources = Array.isArray(contextRecord.externalDisclosureSources)
      ? contextRecord.externalDisclosureSources.filter(
          (source): source is string => typeof source === 'string',
        )
      : []
    // The tool signs at send with the mailbox's agent identity; the approver reads the same signature.
    const frozen = parsed.data.signedMail
    let signed: z.infer<typeof FrozenMailboxSignedBodySchema> = frozen ?? { text: parsed.data.args.text }
    if (!frozen && approval.agentId) {
      const organizationId = actorContext.tenant.organizationId
      const mediaAuthority = approval.channelId ? emailPictureAuthorityForAgent(prisma, {
        agentId: approval.agentId, channelId: approval.channelId, organizationId, teamId: approval.teamId,
      }) : 'refuse'
      try {
        signed = await signOutgoingMail(prisma, {
          organizationId, kind: 'mailbox', mailboxId: connectionId, address: mailbox.address,
          author: { kind: 'agent', agentId: approval.agentId }, body: signed.text,
          teamId: approval.teamId, mediaAuthority,
          documentLinks: { findActive: findActiveEmailDocumentLinks },
          personName: signaturePersonName(prisma, actorContext, deps.personDisplays),
        })
      } catch (error) {
        if (!(error instanceof EmailMediaError)) throw error
        return sendApiError(reply, 409, error.code, describeEmailMediaRefusals(error.refusals, 'send'))
      }
    }
    const preview = await emailDraftPreviewHtml(deps, actorContext.tenant.organizationId, signed)
    if (preview.mediaRefusal) return sendApiError(reply, 409, 'EMAIL_MEDIA_REFUSED', preview.mediaRefusal)
    return sendDraftPreview(reply, {
      approvalId: approval.id, bcc: parsed.data.args.bcc ?? [], cc: parsed.data.args.cc ?? [],
      expiresAt: approval.expiresAt, externalDisclosureSources: externalSources,
      mailboxAddress: mailbox.address, status: approval.status, subject: parsed.data.args.subject ?? '',
      text: signed.text, to: parsed.data.args.to ?? [], html: preview.html,
    })
  })

  app.get('/api/v1/comms/gmail/drafts/approvals/:approvalId/draft', async (request, reply) => {
    privateNoStore(reply)
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { approvalId } = routeParams(request.params, 'approvalId')
    const approval = await prisma.approvalRequest.findFirst({
      select: {
        context: true, expiresAt: true, id: true, requiredApproverUserId: true,
        resumeState: true, status: true,
      },
      where: {
        expiresAt: { gt: new Date() },
        id: approvalId, organizationId: actorContext.tenant.organizationId,
        status: 'pending',
        toolName: 'gmail_draft_send',
      },
    })
    // Gmail sends act as a person's account, so every one is pinned. Keep a
    // guessed id indistinguishable from another member's approval.
    if (!approval || approval.requiredApproverUserId !== actorContext.actor.actorId) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    }
    const parsed = GmailResumeStateSchema.safeParse(approval.resumeState)
    if (!parsed.success) {
      return sendApiError(reply, 409, 'INVALID_RESUME_STATE', 'This draft can no longer be read.')
    }
    const action = await prisma.gmailDraftAction.findFirst({
      select: { connection: { select: { externalUserId: true } }, id: true },
      where: {
        connectionId: parsed.data.args.connectionId,
        id: parsed.data.args.draftId,
        organizationId: actorContext.tenant.organizationId,
        ownerUserId: actorContext.actor.actorId,
      },
    })
    if (!action) return sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    const contextRecord = (approval.context ?? {}) as Record<string, unknown>
    const externalSources = Array.isArray(contextRecord.externalDisclosureSources)
      ? contextRecord.externalDisclosureSources.filter(
          (source): source is string => typeof source === 'string',
        )
      : []
    return sendDraftPreview(reply, {
      approvalId: approval.id,
      bcc: parsed.data.args.reviewed.bcc,
      cc: parsed.data.args.reviewed.cc,
      expiresAt: approval.expiresAt,
      externalDisclosureSources: externalSources,
      mailboxAddress: action.connection.externalUserId,
      status: approval.status,
      subject: parsed.data.args.reviewed.subject,
      text: parsed.data.args.reviewed.body,
      to: parsed.data.args.reviewed.to,
    })
  })
}
