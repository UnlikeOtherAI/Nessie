/**
 * W15 — the deterministic channel write (`message_send`).
 *
 * A workflow publishes under its durable actor's current destination access.
 * Defaults to the installation's channel when the step names none.
 *
 * Authorship mirrors the mailbox path: a user/service starter posts a `user`
 * message as themselves (userId when resolvable); an agent starter posts as
 * that agent. The durable actor id is a service id rather than a user uuid —
 * those rows keep `userId` null, exactly like mailbox actor fallback.
 */

import { Prisma, type PrismaClient } from '@prisma/client'
import { resolveChannelOwningTeamId } from '@nessie/db'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { ensureDefaultThread } from './channels.js'

type TransactionClient = Prisma.TransactionClient

export type WorkflowChannelMessageResult = {
  channelId: string
  messageId: string
  threadId: string
}

const WORKFLOW_MESSAGE_TARGET_ERROR =
  'Message target is unavailable for this workflow run.'

export const createWorkflowChannelMessage = async (
  tx: TransactionClient,
  input: {
    actorContext: AuthorizedActionContext
    body: string
    channelId?: string
    installationChannelId?: string | null
    threadId?: string
    workflowInstallationId: string
    workflowRunId: string
    workflowStepRunId: string
  },
): Promise<WorkflowChannelMessageResult> => {
  // A step form whose channel was chosen and then cleared stores an empty string.
  const channelId = input.channelId || input.installationChannelId || null
  if (!channelId) {
    throw new Error('Workflow message_send requires a channelId (or an installation channel).')
  }
  const { actor, actionContext, tenant } = input.actorContext
  const teamId = tenant.teamId
  if (!teamId) throw new Error(WORKFLOW_MESSAGE_TARGET_ERROR)

  // Lock the destination before checking its audience. In particular a
  // change from public to private must order before or after the insert.
  const [channel] = await tx.$queryRaw<Array<{ publicRoom: boolean }>>`
    SELECT (c.type = 'standard' AND c.visibility = 'public') AS "publicRoom"
    FROM channels c JOIN projects p ON p.id = c.project_id
    WHERE c.id = ${channelId}::uuid AND c.organization_id = ${tenant.organizationId}::uuid
      AND c.system_channel_type IS NULL AND c.dashboard_id IS NULL
      AND c.deleted_at IS NULL AND c.archived_at IS NULL AND p.archived_at IS NULL
      AND NOT c.admin_only_posting
    FOR UPDATE OF c FOR SHARE OF p
  `
  if (!channel || await resolveChannelOwningTeamId(tx, {
    channelId, organizationId: tenant.organizationId,
  }) !== teamId) throw new Error(WORKFLOW_MESSAGE_TARGET_ERROR)

  if (actor.actorType === 'service') {
    // The structural installation actor has a bound public destination and
    // cannot stand in for a member of a restricted room.
    if (!channel.publicRoom || actor.actorId !== input.workflowInstallationId
      || actionContext.effectiveUserId || actionContext.uoaIdentity) throw new Error(WORKFLOW_MESSAGE_TARGET_ERROR)
    const bound = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM workflow_installations
      WHERE id = ${input.workflowInstallationId}::uuid AND organization_id = ${tenant.organizationId}::uuid
        AND channel_id = ${channelId}::uuid AND active = true AND status = 'active'
      FOR SHARE
    `
    if (bound.length === 0) throw new Error(WORKFLOW_MESSAGE_TARGET_ERROR)
  } else {
    const userId = actor.actorType === 'user' ? actor.actorId : actionContext.effectiveUserId
    if (!userId || (await consumeActorHumanAuthority(tx, input.actorContext)).status !== 'allowed') {
      throw new Error(WORKFLOW_MESSAGE_TARGET_ERROR)
    }
    // Room discovery is public within a team. Posting requires participation.
    const members = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM channel_members WHERE channel_id = ${channelId}::uuid AND user_id = ${userId}::uuid
      FOR SHARE
    `
    if (members.length === 0) throw new Error(WORKFLOW_MESSAGE_TARGET_ERROR)
  }

  let threadId = input.threadId
  if (threadId) {
    const threads = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT t.id FROM threads t
      WHERE t.id = ${threadId}::uuid
        AND t.channel_id = ${channelId}::uuid
      FOR UPDATE OF t
    `
    if (threads.length === 0) {
      throw new Error(WORKFLOW_MESSAGE_TARGET_ERROR)
    }
  } else {
    // ensureDefaultThread's reads+create all run against this same tx.
    threadId = await ensureDefaultThread(tx as PrismaClient, channelId)
  }
  const thread = await tx.thread.findFirst({ where: { id: threadId, channelId,
    emailConversation: null, commsConversation: null, ticketWork: { none: {} },
    ...(actor.actorType === 'service' ? { agentId: null } : {}),
  }, select: { id: true } })
  if (!thread) throw new Error(WORKFLOW_MESSAGE_TARGET_ERROR)

  // Attribute the durable actor the way the rest of the system does: user
  // starters post as the user, agent starters as the agent. A service starter
  // (an installation id, not a user uuid) posts with no principal.
  const message = await tx.message.create({
    data: {
      content: input.body,
      role: actor.actorType === 'agent' ? 'assistant' : 'user',
      threadId,
      ...(actor.actorType === 'user' ? { userId: actor.actorId } : {}),
      ...(actor.actorType === 'agent' ? { agentId: actor.actorId } : {}),
      metadata: {
        workflow: {
          runId: input.workflowRunId,
          stepRunId: input.workflowStepRunId,
        },
      } as Prisma.InputJsonValue,
    },
    select: { id: true },
  })

  return {
    channelId,
    messageId: message.id,
    threadId,
  }
}
