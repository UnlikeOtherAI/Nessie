import { randomUUID } from 'node:crypto'
import { selectedTeamIdOf, workflowInstallationInTeamWhere } from '@nessie/db'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseThreadId,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  buildAccessibleChannelWhere, buildDisclosureReadableThreadWhere, canReadCommunicationAgent,
  recordManualStartDelivery, validateWorkflowRunReferences, WorkflowReferenceError,
} from '@nessie/team-admin'
import type { MailboxMessageRecord } from '../contracts/plans-mailbox.js'
import { parseOptional } from './contract-helpers.js'
import { canReadMailboxMessage } from './mailbox-read-access.js'

export const MAILBOX_ERROR_CODES = {
  REFERENCE_NOT_FOUND: 'MAILBOX_REFERENCE_NOT_FOUND',
  THREAD_NOT_FOUND: 'MAILBOX_THREAD_NOT_FOUND',
  THREAD_CHANNEL_MISMATCH: 'MAILBOX_THREAD_CHANNEL_MISMATCH',
  CORRELATION_CONFLICT: 'MAILBOX_CORRELATION_CONFLICT',
  HUMAN_REQUIRED: 'MAILBOX_HUMAN_REQUIRED',
  DESTINATION_REQUIRED: 'MAILBOX_DESTINATION_REQUIRED',
} as const

export class MailboxError extends Error {
  override readonly name = 'MailboxError'

  constructor(public readonly code: string, message: string) {
    super(message)
  }
}

const mapMailboxMessage = (message: {
  attempts: number
  body: string
  channelId: string | null
  claimedAt: Date | null
  correlationId: string | null
  createdAt: Date
  deliveredAt: Date | null
  fromAgentId: string | null
  id: string
  organizationId: string
  planId: string | null
  planStepId: string | null
  workflowRunId: string | null
  workflowStepRunId: string | null
  status: 'dead_letter' | 'delivered' | 'processing' | 'queued'
  subject: string | null
  threadId: string | null
  toAgentId: string | null
  updatedAt: Date
  visibleAt: Date
}): MailboxMessageRecord => ({
  id: message.id,
  organizationId: parseOrganizationId(message.organizationId),
  planId: message.planId ?? undefined,
  planStepId: message.planStepId ?? undefined,
  workflowRunId: message.workflowRunId ?? undefined,
  workflowStepRunId: message.workflowStepRunId ?? undefined,
  fromAgentId: parseOptional(message.fromAgentId, parseAgentId),
  toAgentId: parseOptional(message.toAgentId, parseAgentId),
  channelId: parseOptional(message.channelId, parseChannelId),
  threadId: parseOptional(message.threadId, parseThreadId),
  subject: message.subject ?? undefined,
  body: message.body,
  correlationId: message.correlationId ?? undefined,
  status: message.status,
  attempts: message.attempts,
  visibleAt: message.visibleAt.toISOString(),
  claimedAt: message.claimedAt?.toISOString(),
  deliveredAt: message.deliveredAt?.toISOString(),
  createdAt: message.createdAt.toISOString(),
  updatedAt: message.updatedAt.toISOString(),
})

const MAILBOX_LIST_LIMIT = 200

export const listMailboxMessages = async (
  prisma: PrismaClient,
  organizationId: string,
  input: {
    planId?: string
    toAgentId?: string
    actor: AuthorizedActionContext
  },
): Promise<MailboxMessageRecord[]> => {
  if (!input.actor.tenant.teamId || input.actor.actor.actorType !== 'user') return []
  const messages = await prisma.agentMailboxMessage.findMany({
    where: {
      organizationId,
      thread: buildDisclosureReadableThreadWhere({
        organizationId,
        teamId: input.actor.tenant.teamId,
        userId: input.actor.actor.actorId,
      }),
      ...(input.planId ? { planId: input.planId } : {}),
      ...(input.toAgentId ? { toAgentId: input.toAgentId } : {}),
    },
    select: {
      attempts: true,
      body: true,
      channelId: true,
      claimedAt: true,
      correlationId: true,
      createdAt: true,
      deliveredAt: true,
      fromAgentId: true,
      id: true,
      organizationId: true,
      planId: true,
      planStepId: true,
      status: true,
      subject: true,
      threadId: true,
      toAgentId: true,
      updatedAt: true,
      visibleAt: true,
      workflowRunId: true,
      workflowStepRunId: true,
    },
    orderBy: [{ createdAt: 'desc' }],
    take: MAILBOX_LIST_LIMIT,
  })

  const readable = await Promise.all(messages.map(async (message) =>
    await canReadMailboxMessage(prisma, input.actor, message.id) ? message : null))
  return readable.filter((message) => message !== null).map(mapMailboxMessage)
}

export const createMailboxMessage = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  input: {
    body: string
    channelId?: string
    correlationId?: string
    fromAgentId?: string
    planId?: string
    planStepId?: string
    workflowRunId?: string
    workflowStepRunId?: string
    subject?: string
    threadId?: string
    toAgentId?: string
  },
): Promise<MailboxMessageRecord> => {
  if (input.toAgentId && actor.actor.actorType !== 'user') {
    throw new MailboxError(MAILBOX_ERROR_CODES.HUMAN_REQUIRED, 'An addressed mailbox message needs a human sender')
  }
  if (input.toAgentId && !input.channelId && !input.threadId) {
    throw new MailboxError(MAILBOX_ERROR_CODES.DESTINATION_REQUIRED, 'A dispatch needs a channel or thread')
  }
  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  const viewer = { organizationId, teamId, userId: actor.actor.actorId }
  const missingReference = () => new MailboxError(MAILBOX_ERROR_CODES.REFERENCE_NOT_FOUND, 'Mailbox reference not found')
  for (const agentId of new Set([input.fromAgentId, input.toAgentId])) {
    if (agentId && !await canReadCommunicationAgent(prisma, actor, agentId)) throw missingReference()
  }
  try {
    await validateWorkflowRunReferences(prisma, organizationId, teamId, {
      planId: input.planId, planStepId: input.planStepId,
    })
  } catch (error) {
    if (error instanceof WorkflowReferenceError) throw missingReference()
    throw error
  }
  const runScope = { organizationId, installation: workflowInstallationInTeamWhere(teamId) }
  if (input.workflowRunId && !await prisma.workflowRun.count({
    where: { id: input.workflowRunId, ...runScope },
  })) throw missingReference()
  if (input.workflowStepRunId && !await prisma.workflowStepRun.count({
    where: { id: input.workflowStepRunId, workflowRunId: input.workflowRunId, workflowRun: runScope },
  })) throw missingReference()
  let resolvedChannelId = input.channelId
  if (!input.threadId && resolvedChannelId && !await prisma.channel.count({
    where: { id: resolvedChannelId, ...buildAccessibleChannelWhere(viewer) },
  })) throw missingReference()
  if (input.threadId) {
    const thread = await prisma.thread.findFirst({
      where: { id: input.threadId, ...buildDisclosureReadableThreadWhere(viewer) },
      select: { channelId: true },
    })
    if (!thread) {
      throw new MailboxError(MAILBOX_ERROR_CODES.THREAD_NOT_FOUND, 'Mailbox thread not found')
    }
    if (resolvedChannelId && resolvedChannelId !== thread.channelId) {
      throw new MailboxError(
        MAILBOX_ERROR_CODES.THREAD_CHANNEL_MISMATCH,
        'Mailbox thread does not belong to the requested channel',
      )
    }

    resolvedChannelId = thread.channelId
  }

  let message
  try {
    message = await prisma.$transaction(async tx => {
      const id = randomUUID()
      const receipt = input.toAgentId
        ? await recordManualStartDelivery(tx, actor, { agentId: input.toAgentId }, {
          kind: 'mailbox_dispatch', subjectId: id, actionKey: input.correlationId ?? id,
          binding: { channelId: resolvedChannelId ?? null, threadId: input.threadId ?? null },
        })
        : undefined
      return tx.agentMailboxMessage.create({ data: {
        id,
        organizationId,
        planId: input.planId,
        planStepId: input.planStepId,
        workflowRunId: input.workflowRunId,
        workflowStepRunId: input.workflowStepRunId,
        creationTeamId: teamId,
        actorId: actor.actor.actorId,
        actorType: actor.actor.actorType,
        triggerDeliveryId: receipt?.triggerDeliveryId,
        ...(receipt && actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}),
        fromAgentId: input.fromAgentId,
        toAgentId: input.toAgentId,
        channelId: resolvedChannelId,
        threadId: input.threadId,
        subject: input.subject,
        body: input.body,
        correlationId: input.correlationId,
      } })
    })
  }
  catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002' &&
      input.toAgentId &&
      input.correlationId
    ) {
      const existing = await prisma.agentMailboxMessage.findFirst({
        where: {
          organizationId,
          toAgentId: input.toAgentId,
          correlationId: input.correlationId,
        },
      })
      if (existing) {
        const matchesExistingRequest =
          existing.body === input.body &&
          existing.channelId === (resolvedChannelId ?? null) &&
          existing.fromAgentId === (input.fromAgentId ?? null) &&
          existing.planId === (input.planId ?? null) &&
          existing.planStepId === (input.planStepId ?? null) &&
          existing.workflowRunId === (input.workflowRunId ?? null) &&
          existing.workflowStepRunId === (input.workflowStepRunId ?? null) &&
          existing.subject === (input.subject ?? null) &&
          existing.threadId === (input.threadId ?? null)

        const canReturnExisting = existing.threadId
          ? await canReadMailboxMessage(prisma, actor, existing.id)
          : existing.creationTeamId === teamId && existing.actorId === actor.actor.actorId
            && existing.actorType === actor.actor.actorType
        if (!canReturnExisting || !matchesExistingRequest) {
          throw new MailboxError(
            MAILBOX_ERROR_CODES.CORRELATION_CONFLICT,
            'Correlation ID already belongs to a different mailbox message',
          )
        }

        return mapMailboxMessage(existing)
      }
    }
    throw error
  }

  return mapMailboxMessage(message)
}

export type MailboxClaimResult =
  | { kind: 'claimed'; message: MailboxMessageRecord }
  | { kind: 'not_claimable' }
  | { kind: 'not_found' }

export const claimMailboxMessage = async (
  prisma: PrismaClient,
  organizationId: string,
  messageId: string,
): Promise<MailboxClaimResult> => {
  const existing = await prisma.agentMailboxMessage.findFirst({
    where: {
      id: messageId,
      organizationId,
    },
  })

  if (!existing) {
    return { kind: 'not_found' }
  }

  const now = new Date()

  const claimed = await prisma.agentMailboxMessage.updateMany({
    where: {
      id: messageId,
      organizationId,
      status: 'queued',
      claimedAt: null,
      deliveredAt: null,
      visibleAt: {
        lte: now,
      },
    },
    data: {
      status: 'processing',
      claimedAt: now,
      attempts: {
        increment: 1,
      },
    },
  })

  if (claimed.count === 0) {
    return { kind: 'not_claimable' }
  }

  const message = await prisma.agentMailboxMessage.findUnique({
    where: { id: messageId },
  })
  if (!message) {
    return { kind: 'not_found' }
  }

  return {
    kind: 'claimed',
    message: mapMailboxMessage(message),
  }
}

export type MailboxDeliveryResult =
  | { kind: 'delivered'; message: MailboxMessageRecord }
  | { kind: 'not_deliverable' }
  | { kind: 'not_found' }

export const markMailboxMessageDelivered = async (
  prisma: PrismaClient,
  organizationId: string,
  messageId: string,
): Promise<MailboxDeliveryResult> => {
  const existing = await prisma.agentMailboxMessage.findFirst({
    where: {
      id: messageId,
      organizationId,
    },
  })

  if (!existing) {
    return { kind: 'not_found' }
  }

  const delivered = await prisma.agentMailboxMessage.updateMany({
    where: {
      id: messageId,
      organizationId,
      status: 'processing',
      claimedAt: {
        not: null,
      },
      deliveredAt: null,
    },
    data: {
      status: 'delivered',
      deliveredAt: new Date(),
    },
  })

  if (delivered.count === 0) {
    return { kind: 'not_deliverable' }
  }

  const message = await prisma.agentMailboxMessage.findUnique({
    where: { id: messageId },
  })
  if (!message) {
    return { kind: 'not_found' }
  }

  return {
    kind: 'delivered',
    message: mapMailboxMessage(message),
  }
}
