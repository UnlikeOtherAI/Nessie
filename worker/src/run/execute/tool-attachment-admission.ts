import type { PrismaClient } from '@prisma/client'
import {
  ConnectedMailForwardedAttachmentSchema,
  EmailAttachmentIdsSchema,
  MESSAGE_ATTACHMENT_LIMIT,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { z } from 'zod'

import { admitRunAttachmentRead } from '../first-party-attachments.js'
import type { McpToolEntry } from '../mcp-toolset.js'
import { effectiveUserIdOfActor } from '../pa-tools/access.js'
import { recordKnowledgeSpaceRead, recordKnowledgeVersionBasis } from '../pa-tools/knowledge-basis.js'
import { toolDeniedResult } from './policy.js'
import type { ToolAuthorizationDecision } from './tool-authorization-contract.js'
import type { RunContext } from './types.js'

const MAIL_AND_CLIENTS_ATTACHMENT_TOOLS = new Set([
  'email_send',
  'mailbox_send',
  'mailbox_compose',
  'gmail_draft_create',
  'gmail_draft_update',
  'm365_compose',
  'm365_send',
  'clients_reply',
])

const MAIL_SOURCE_TOOLS = new Set([
  'email_send',
  'mailbox_send',
  'mailbox_compose',
  'gmail_draft_create',
  'gmail_draft_update',
  'm365_compose',
  'm365_send',
])

const DocumentIdsSchema = z.array(z.string().uuid()).max(MESSAGE_ATTACHMENT_LIMIT)
const ForwardedAttachmentsSchema = z.array(ConnectedMailForwardedAttachmentSchema).max(MESSAGE_ATTACHMENT_LIMIT)

const attachmentUnavailable = (
  toolName: string,
  args: Record<string, unknown>,
): Extract<ToolAuthorizationDecision, { decision: 'deny' }> => ({
  decision: 'deny',
  result: toolDeniedResult(toolName, args, {
    message: 'An attachment is unavailable. Nothing was sent.',
    reason: 'attachment_unavailable',
  }),
})

const admitDocumentIds = async (
  prisma: PrismaClient,
  context: RunContext,
  rawDocumentIds: unknown,
): Promise<void> => {
  if (rawDocumentIds === undefined) return
  const parsed = DocumentIdsSchema.safeParse(rawDocumentIds)
  if (!parsed.success || parsed.data.length === 0) return

  const pages = await prisma.knowledgePage.findMany({
    where: {
      id: { in: parsed.data },
      organizationId: context.channel.organizationId,
    },
    select: {
      publishedVersionId: true,
      space: {
        select: {
          id: true,
          organizationId: true,
          ownerAgentId: true,
          projectId: true,
          teamId: true,
          channelId: true,
          userId: true,
          visibility: true,
        },
      },
      versions: {
        orderBy: { versionNumber: 'desc' },
        take: 1,
        select: {
          basisScopes: { select: { scopeId: true, scopeType: true } },
          disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
        },
      },
    },
  })
  for (const page of pages) {
    recordKnowledgeSpaceRead({ consumedSources: context.consumedSources }, [page.space])
    const version = page.versions[0]
    if (version) {
      recordKnowledgeVersionBasis({ consumedSources: context.consumedSources }, version)
    }
  }
}

const admitForwardedAttachments = async (
  prisma: PrismaClient,
  context: RunContext,
  toolActorContext: AuthorizedActionContext,
  rawForwarded: unknown,
): Promise<void> => {
  if (rawForwarded === undefined) return
  const parsed = ForwardedAttachmentsSchema.safeParse(rawForwarded)
  if (!parsed.success || parsed.data.length === 0) return

  const effectiveUserId = effectiveUserIdOfActor(toolActorContext)
  for (const item of parsed.data) {
    if (item.source === 'mailbox') {
      const mailbox = await prisma.mailboxConnection.findFirst({
        where: { id: item.accountId, organizationId: context.channel.organizationId },
        select: { ownerUserId: true, teamId: true },
      })
      if (mailbox?.ownerUserId) {
        context.consumedSources.add({ scopeType: 'user', scopeId: mailbox.ownerUserId })
        context.consumedSources.addPrivateConversationSource({
          sourceAuthorUserId: null,
          sourceChannelId: `mailbox:${mailbox.ownerUserId}`,
        })
      } else if (mailbox?.teamId) {
        context.consumedSources.add({ scopeType: 'team', scopeId: mailbox.teamId })
      }
      continue
    }
    if (effectiveUserId) {
      context.consumedSources.add({ scopeType: 'user', scopeId: effectiveUserId })
      context.consumedSources.addPrivateConversationSource({
        sourceAuthorUserId: null,
        sourceChannelId: `mail:${effectiveUserId}`,
      })
    }
  }
}

/**
 * Pre-admit attachments, Docs pages, and forwarded mail files into the run's
 * consumed-source sink BEFORE egress and private-conversation write gates run.
 */
export const admitToolAttachmentAndSourceArgs = async (
  prisma: PrismaClient,
  context: RunContext,
  toolActorContext: AuthorizedActionContext,
  toolName: string,
  args: Record<string, unknown>,
  fileTool: McpToolEntry | undefined,
): Promise<Extract<ToolAuthorizationDecision, { decision: 'deny' }> | null> => {
  const scope = {
    organizationId: context.channel.organizationId,
    channelId: context.channel.id,
    owningTeamId: context.channel.owningTeamId ?? null,
    actorContext: toolActorContext,
    consumedSources: context.consumedSources,
  }

  if (MAIL_AND_CLIENTS_ATTACHMENT_TOOLS.has(toolName)) {
    const parsedIds = EmailAttachmentIdsSchema.safeParse(args.attachmentIds ?? [])
    if (!parsedIds.success) {
      return attachmentUnavailable(toolName, args)
    }
    for (const id of parsedIds.data) {
      const file = await admitRunAttachmentRead(prisma, scope, id)
      if (!file) return attachmentUnavailable(toolName, args)
    }
  }

  if (MAIL_SOURCE_TOOLS.has(toolName)) {
    await admitDocumentIds(prisma, context, args.documentIds)
    await admitForwardedAttachments(prisma, context, toolActorContext, args.forwardedAttachments)
  }

  if (toolName === 'sheet_create' && typeof args.fromAttachmentId === 'string' && args.fromAttachmentId.trim() !== '') {
    const file = await admitRunAttachmentRead(prisma, scope, args.fromAttachmentId.trim())
    if (!file) {
      return {
        decision: 'deny',
        result: toolDeniedResult(toolName, args, {
          message: 'That attachment could not be read.',
          reason: 'attachment_unavailable',
        }),
      }
    }
  }

  if (
    toolName === 'dashboard_source_import'
    && typeof args.sourceAttachmentId === 'string'
    && args.sourceAttachmentId.trim() !== ''
  ) {
    const file = await admitRunAttachmentRead(prisma, scope, args.sourceAttachmentId.trim())
    if (!file) {
      return {
        decision: 'deny',
        result: toolDeniedResult(toolName, args, {
          message: 'Source attachment is not available.',
          reason: 'attachment_unavailable',
        }),
      }
    }
  }

  if (fileTool?.originalToolName === 'bill_attach' && typeof args.attachmentId === 'string') {
    await admitRunAttachmentRead(prisma, scope, args.attachmentId)
  }

  return null
}
