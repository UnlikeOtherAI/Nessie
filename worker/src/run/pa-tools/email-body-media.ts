import { loadConfig } from '@nessie/config'
import { parseAgentId, parseOrganizationId, type AuthorizedActionContext } from '@nessie/schemas'
import type { FileService } from '@nessie/runtime'
import { findActiveEmailDocumentLinks, readShareableEmailDocument } from '@nessie/team-admin/document-public-links'
import {
  buildSubscriberEmailDocument, decodeClientsReplyToken, SubscriberEmailArgsSchema, subscriberEmailPictureBody,
  subscriberEmailPictureIds,
} from '@nessie/team-admin'
import {
  checkAgentEmailBodyMedia, describeEmailMediaRefusals, EmailMediaError, hasEmailBodyMedia, prepareAgentEmailBodyMedia,
} from '@nessie/team-admin/email-media'
import { toolDeniedResult } from '../execute/policy.js'
import type { PrismaClient } from '@prisma/client'
import type { RunContext } from '../execute/types.js'
import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { admitAttachmentRead, AttachmentReadRefused } from './attachment-read-access.js'
import type { KnowledgeReadContext } from './knowledge-access-viewers.js'
import { recordKnowledgeSpaceRead, recordKnowledgeVersionRead } from './knowledge-basis.js'
import { loadReadableVersion, openReadablePage } from './knowledge-page-gate.js'

export const agentEmailDocumentLinks = { findActive: findActiveEmailDocumentLinks }

type EmailMediaContext = KnowledgeReadContext & Pick<BuiltinToolRuntimeContext, 'consumedSources'>

export const runEmailMediaContext = (
  prisma: PrismaClient, context: RunContext, actorContext: AuthorizedActionContext, messageId = '',
): EmailMediaContext => ({
  prisma, actorContext, runContext: context,
  run: { ...context.run, messageId: context.run.triggerMessageId ?? messageId },
  agentId: context.agent.id,
  channel: { ...context.channel, organizationId: parseOrganizationId(context.channel.organizationId) },
  consumedSources: context.consumedSources,
})

/** A hosted mailbox's accountable authorizer is not a person the ordinary agent acts for. */
export const hostedEmailMediaContext = (
  prisma: PrismaClient, context: RunContext, actor: AuthorizedActionContext, messageId?: string,
): EmailMediaContext => runEmailMediaContext(prisma, context, context.run.principalUserId ? actor : {
  ...actor,
  actor: { actorType: 'agent', actorId: parseAgentId(context.agent.id) },
  actionContext: { ...actor.actionContext, effectiveUserId: undefined, uoaIdentity: undefined },
}, messageId)

const readPage = async (context: EmailMediaContext, pageId: string, input: {
  attachmentId?: string; spaceId?: string; versionId?: string
}) => {
  const opened = await openReadablePage(context, pageId)
  if ('refused' in opened || opened.page.teamId !== resolveRunTeamId(context)
    || (input.spaceId && opened.space.id !== input.spaceId)) return null
  const versionId = input.versionId ?? (input.attachmentId ? opened.page.latestVersion?.id
    : opened.page.publishedVersionId ?? opened.page.latestVersion?.id)
  const selected = versionId && await loadReadableVersion(context, opened, versionId)
  // A reader who holds only the published revision may still name exactly that file.
  const version = input.attachmentId && (!selected || 'refused' in selected || selected.attachmentId !== input.attachmentId)
    && opened.page.publishedVersionId && opened.page.publishedVersionId !== versionId
    ? await loadReadableVersion(context, opened, opened.page.publishedVersionId) : selected
  if (!version || 'refused' in version || (input.attachmentId && version.attachmentId !== input.attachmentId)) return null
  recordKnowledgeSpaceRead(context, [opened.space])
  recordKnowledgeVersionRead(context, version, opened.space.id)
  return opened.page
}

/**
 * The pictures of an email an agent sends its subscribers, as the media pipeline's body, so they enter the run's
 * sources before the gate decides whether a person reviews it; null when it names none, or when its blocks are
 * refused (the handler says why).
 */
const subscriberEmailMediaBody = (args: Record<string, unknown>): string | null => {
  const parsed = SubscriberEmailArgsSchema.safeParse(args)
  if (!parsed.success) return null
  try {
    const pictureIds = subscriberEmailPictureIds(buildSubscriberEmailDocument(parsed.data))
    return pictureIds.length ? subscriberEmailPictureBody(pictureIds) : null
  } catch {
    return null
  }
}

/** The body whose pictures and document links a send admits before its gate, or null when it has none. */
const sendBodyMedia = (toolName: string, args: Record<string, unknown>): string | null => {
  if (toolName === 'email_subscribers_send') return subscriberEmailMediaBody(args)
  if (!['clients_reply', 'mailbox_send', 'email_send'].includes(toolName)
    || typeof args.text !== 'string' || !hasEmailBodyMedia(args.text)) return null
  return args.text
}

/** Admit media alongside ordinary attachments, before the run's disclosure decision. */
export const admitSendBodyMedia = async (prisma: PrismaClient, context: RunContext,
  actorContext: AuthorizedActionContext, toolName: string, args: Record<string, unknown>) => {
  const body = sendBodyMedia(toolName, args)
  if (!body) return
  if (toolName === 'clients_reply') {
    const token = decodeClientsReplyToken(args.replyToken)
    if (!token || !await prisma.commsStream.findFirst({ where: { id: token.s,
      endpoint: { provider: 'email', organizationId: context.channel.organizationId } }, select: { id: true } })) return
  }
  try {
    const mediaContext = toolName === 'email_send' ? hostedEmailMediaContext(prisma, context, actorContext)
      : runEmailMediaContext(prisma, context, actorContext)
    await agentEmailMedia(mediaContext, 'send').admit(body)
  } catch (error) {
    if (!(error instanceof Error) || !(error.cause instanceof EmailMediaError)) throw error
    return { decision: 'deny' as const, result: toolDeniedResult(toolName, args, {
      message: error.message, reason: 'attachment_unavailable',
    }) }
  }
}

const readRunEmailPicture = (context: EmailMediaContext) => async (attachmentId: string) => {
  const { prisma, channel } = context
  const organizationId = channel.organizationId
  const attachment = await prisma.attachment.findFirst({ where: { id: attachmentId, organizationId } })
  if (!attachment) return null
  if (!attachment.messageId && !attachment.emailMessageId && !attachment.taskId
    && !attachment.commsMessageId && !attachment.executorCommandId) {
    const owners = await prisma.knowledgePageVersion.findMany({
      where: { attachmentId, page: { organizationId } }, distinct: ['pageId'], select: { pageId: true },
    })
    if (owners.length || attachment.knowledgePageId) {
      for (const { pageId } of owners) {
        if (await readPage(context, pageId, { attachmentId })) return attachment
      }
      return null
    }
  }
  try {
    await admitAttachmentRead(context, attachment)
    return attachment
  } catch (error) {
    if (error instanceof AttachmentReadRefused) return null
    throw error
  }
}

export const emailMediaRefusal = (error: unknown, intent: 'review' | 'send'): never => {
  if (error instanceof EmailMediaError) {
    throw new Error(describeEmailMediaRefusals(error.refusals, intent), { cause: error })
  }
  throw error
}

export const agentEmailMedia = (context: EmailMediaContext, intent: 'review' | 'send', files?: FileService) => {
  const organizationId = context.channel.organizationId
  const teamId = resolveRunTeamId(context)
  const userId = resolveEffectiveUserId(context)
  const actor = { kind: 'agent' as const, intent, actorId: userId ?? context.agentId,
    actorType: userId ? 'user' as const : 'agent' as const }
  const readPicture = readRunEmailPicture(context)
  const deps = {
    db: context.prisma, documentLinks: agentEmailDocumentLinks, readPicture,
    readDocument: async ({ pageId, spaceId }: { pageId: string; spaceId: string }) => {
      const candidate = await readShareableEmailDocument(context.prisma, { organizationId, teamId }, pageId)
      const page = await readPage(context, pageId, { spaceId, versionId: candidate?.versionId })
      return page ? { title: candidate?.title ?? page.title, shareable: Boolean(candidate) } : null
    },
  }
  const input = (body: string) => ({ actor, organizationId, teamId, body })
  return {
    documentLinks: agentEmailDocumentLinks,
    mediaAuthority: async (id: string) => Boolean(await readPicture(id)),
    admit: async (body: string): Promise<void> => {
      if (!hasEmailBodyMedia(body)) return
      const { refusals } = await checkAgentEmailBodyMedia(deps, input(body))
      if (refusals.length) emailMediaRefusal(new EmailMediaError(refusals), intent)
    },
    prepare: async (body: string, beforePublish?: () => void): Promise<void> => {
      if (!hasEmailBodyMedia(body)) return
      const result = await prepareAgentEmailBodyMedia({
        ...deps, files: files ?? fileServiceFor(context.prisma), publicAssetUrl: loadConfig().storage.publicAssetUrl,
      }, input(body), beforePublish)
      if (!result.ok) emailMediaRefusal(new EmailMediaError(result.refusals), intent)
    },
  }
}
