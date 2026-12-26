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
  'm365_send',
])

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
        // Record only the real user UUID scope (matching `recordPrivateMailRead`):
        // synthetic non-UUID channel strings would fail `@db.Uuid` basis writes.
        context.consumedSources.assembled().add({ scopeType: 'user', scopeId: mailbox.ownerUserId })
      } else if (mailbox?.teamId) {
        context.consumedSources.add({ scopeType: 'team', scopeId: mailbox.teamId })
      }
      continue
    }
    if (effectiveUserId) {
      context.consumedSources.assembled().add({ scopeType: 'user', scopeId: effectiveUserId })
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
