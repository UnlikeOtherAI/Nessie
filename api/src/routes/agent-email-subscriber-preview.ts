import type { FastifyInstance } from 'fastify'
import { canAccessAttachment } from '@nessie/dashboard'
import { selectedTeamIdOf } from '@nessie/db'
import { hashJsonValue } from '@nessie/runtime'
import { EmailDraftPreviewSchema, isAdminActor, UiLanguageSchema, UserPreferencesSchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import {
  buildSubscriberEmailDocument,
  newsletterOrigins,
  renderSubscriberEmail,
  subscriberEmailPictureIds,
  SubscriberEmailArgsSchema,
  subscriberEmailStopUrl,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, sendApiError } from '../lib/api.js'
import { readFamilyOrigin } from '../lib/family-origin.js'
import type { RouteDeps } from './types.js'

/*
 * The email a person is asked to approve before an agent sends it to the
 * people who switched its emails on (docs/standards/agent-email-subscribers.md
 * → "When a person reviews it"). It is drawn from the frozen call the approval
 * resumes, by the same builder the send uses, in the reviewer's language, so
 * what they approve is what goes. Only the approval's pinned reviewer reads it,
 * in the approval's team; anyone else gets the same answer as a missing id.
 */

const PICTURE_MAX_BYTES = 5 * 1024 * 1024
const PICTURES_MAX_BYTES = 15 * 1024 * 1024

const FrozenCallSchema = z.object({ args: z.record(z.string(), z.unknown()) })

type PictureReader = {
  actor: AuthorizedActionContext
  deps: RouteDeps
  organizationId: string
  teamId: string
}

/** Each picture the reviewer may read, as a data address; one they may not is left out of the preview. */
const readPictures = async (input: PictureReader, ids: readonly string[]): Promise<Map<string, string>> => {
  const pictures = new Map<string, string>()
  let total = 0
  for (const id of ids) {
    const row = await input.deps.prisma.attachment.findFirst({ where: { id, organizationId: input.organizationId } })
    if (!row || !row.mime.startsWith('image/') || Number(row.sizeBytes) > PICTURE_MAX_BYTES
      || total + Number(row.sizeBytes) > PICTURES_MAX_BYTES) continue
    if (!await canAccessAttachment(input.deps.prisma, row, { organizationId: input.organizationId,
      sourceActor: input.actor, teamId: input.teamId, userId: input.actor.actor.actorId,
      uoaIdentity: input.actor.actionContext.uoaIdentity })) continue
    const opened = await input.deps.fileService.openStream(id, input.organizationId)
    if (!opened) continue
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of opened.stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
      size += bytes.length
      if (size > PICTURE_MAX_BYTES) break
      chunks.push(bytes)
    }
    opened.stream.destroy()
    if (size > PICTURE_MAX_BYTES) continue
    total += size
    pictures.set(id, `data:${row.mime};base64,${Buffer.concat(chunks).toString('base64')}`)
  }
  return pictures
}

export const registerAgentEmailSubscriberPreviewRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps

  app.get('/api/agent-email/approvals/:approvalId/subscriber-email', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const notFound = () => sendApiError(reply, 404, 'NOT_FOUND', 'Approval not found.')
    const teamId = selectedTeamIdOf(actor.tenant)
    if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId || !teamId) return notFound()
    const { approvalId } = request.params as { approvalId: string }
    const organizationId = actor.tenant.organizationId
    const approval = await prisma.approvalRequest.findFirst({
      select: { agentId: true, argsHash: true, context: true, expiresAt: true, id: true,
        requiredApproverUserId: true, resumeState: true, status: true },
      where: { expiresAt: { gt: new Date() }, id: approvalId, organizationId, status: 'pending', teamId,
        toolName: 'email_subscribers_send' },
    })
    if (!approval?.agentId) return notFound()
    // A pinned approval is that person's alone; an unpinned one falls back to the owner role, as the gate does.
    if (approval.requiredApproverUserId
      ? approval.requiredApproverUserId !== actor.actor.actorId : !isAdminActor(actor)) return notFound()

    const frozen = FrozenCallSchema.safeParse(approval.resumeState)
    const args = frozen.success && hashJsonValue(frozen.data.args) === approval.argsHash
      ? SubscriberEmailArgsSchema.safeParse(frozen.data.args) : null
    if (!args?.success) return sendApiError(reply, 409, 'INVALID_RESUME_STATE', 'This email can no longer be read.')
    let document
    try {
      document = buildSubscriberEmailDocument(args.data)
    } catch {
      return sendApiError(reply, 409, 'INVALID_RESUME_STATE', 'This email can no longer be read.')
    }

    const [agent, mailbox, reader] = await Promise.all([
      prisma.agent.findUnique({ select: { name: true }, where: { id: approval.agentId } }),
      // The address the send goes from: the agent's own in this team (`loadSubscriberMailbox`).
      prisma.agentMailbox.findFirst({ select: { address: true }, where: { agentId: approval.agentId, deletedAt: null,
        organizationId, principalUserId: null, retiredAt: null, teamId } }),
      prisma.user.findUnique({ select: { preferences: true }, where: { id: actor.actor.actorId } }),
    ])
    if (!agent || !mailbox) return notFound()
    const language = UiLanguageSchema.safeParse(UserPreferencesSchema.safeParse(reader?.preferences).data?.language)
      .data ?? 'en-GB'
    const pictures = await readPictures({ actor, deps, organizationId, teamId }, subscriberEmailPictureIds(document))
    const origins = newsletterOrigins(deps.config)
    const stopUrl = await subscriberEmailStopUrl(prisma, { admin: origins.admin, agentId: approval.agentId,
      familyOrigin: readFamilyOrigin(), teamId })
    const copy = renderSubscriberEmail({ agentName: agent.name, assetOrigin: origins.admin, document, language,
      pictureUrl: (id) => pictures.get(id) ?? null, previewText: args.data.previewText ?? '', stopUrl,
      subject: args.data.subject })
    const context = (approval.context ?? {}) as Record<string, unknown>
    const sources = Array.isArray(context.externalDisclosureSources)
      ? context.externalDisclosureSources.filter((source): source is string => typeof source === 'string') : []
    return createApiResponse(EmailDraftPreviewSchema.parse({
      approvalId: approval.id, bcc: [], cc: [], expiresAt: approval.expiresAt.toISOString(),
      externalDisclosureSources: sources, html: copy.html, mailboxAddress: mailbox.address,
      status: approval.status, subject: args.data.subject, text: copy.text, to: [],
    }))
  })
}
