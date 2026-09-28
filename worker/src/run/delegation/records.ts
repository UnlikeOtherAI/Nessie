import type { AgentDelegation, Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import {
  BasisScopeSchema, PrivateConversationSourceSchema,
  type BasisScope, type PrivateConversationSource,
} from '../execute/disclosure-basis.js'
import { persistablePrivateConversationSources } from '../execute/private-conversation-source-storage.js'
import { effectiveUserIdOfActor } from '../pa-tools/access.js'

export type DelegationTx = Prisma.TransactionClient
export const TERMINAL_DELEGATION_STATES = ['completed', 'failed', 'cancelled']
export const ACTIVE_DELEGATION_STATES = ['queued', 'working', 'awaiting_input']

/** Only the authorization viewer changes; execution retains its actual actor. */
export const delegationViewerActor = async (
  prisma: PrismaClient, actorContext: AuthorizedActionContext,
): Promise<AuthorizedActionContext> => {
  const userId = effectiveUserIdOfActor(actorContext)
  if (!userId) throw new Error('A saved specialist assignment requires an authorized requesting person.')
  const member = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: actorContext.tenant.organizationId, userId } },
    select: { role: true, deactivatedAt: true },
  })
  if (!member || member.deactivatedAt) throw new Error('The requesting person no longer has active access.')
  return { ...actorContext, actor: { ...actorContext.actor, actorType: 'user', actorId: userId, roles: [member.role] } }
}

/** All fan-out, result settlement and return claims share one durable job lock. */
export const lockDelegationJob = async (tx: DelegationTx, rootRunId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`agent-delegation:${rootRunId}`}, 0))`
}

export type DelegationLineage = {
  basis: BasisScope[]
  privateSources: PrivateConversationSource[]
}

export const delegationLineage = (record: AgentDelegation, result = false): DelegationLineage => ({
  basis: BasisScopeSchema.array().parse(result ? record.resultDisclosureBasis : record.briefDisclosureBasis),
  privateSources: PrivateConversationSourceSchema.array().parse(result ? record.resultPrivateSources : record.briefPrivateSources),
})

/** Hidden instructions still retain the full, unsubtracted source union. */
export const createDelegationMessage = async (
  tx: DelegationTx,
  input: DelegationLineage & {
    clientMessageId: string; content: string; organizationId: string; threadId: string
  },
): Promise<{ id: string }> => {
  const message = await tx.message.upsert({
    where: { threadId_clientMessageId: { threadId: input.threadId, clientMessageId: input.clientMessageId } },
    create: {
      clientMessageId: input.clientMessageId, content: input.content,
      role: 'system', threadId: input.threadId,
    },
    update: {}, select: { id: true },
  })
  if (input.basis.length) await tx.messageBasisScope.createMany({
    data: input.basis.map((scope) => ({ ...scope, messageId: message.id, organizationId: input.organizationId })),
    skipDuplicates: true,
  })
  const sources = await persistablePrivateConversationSources(tx, input.privateSources)
  if (sources.length) await tx.messageDisclosureSource.createMany({
    data: sources.map((source) => ({ ...source, messageId: message.id, organizationId: input.organizationId })),
    skipDuplicates: true,
  })
  return message
}

/** Rebuild automation authority rather than carrying approval proofs or machine leases. */
export const delegationActor = (
  source: AuthorizedActionContext,
  input: {
    agentId: string; channelId: string; organizationId: string; projectId: string;
    teamId: string; taskId?: string; threadId: string
  },
): AuthorizedActionContext => AuthorizedActionContextSchema.parse({
  actor: source.actor,
  tenant: {
    organizationId: input.organizationId, projectId: input.projectId,
    teamId: input.teamId, channelId: input.channelId,
  },
  actionContext: {
    requestId: source.actionContext.requestId,
    purpose: 'agent.specialist_delegation',
    agentId: input.agentId, channelId: input.channelId,
    taskId: input.taskId, threadId: input.threadId,
    effectiveUserId: source.actionContext.effectiveUserId
      ?? (source.actor.actorType === 'user' ? source.actor.actorId : undefined),
    uoaIdentity: source.actionContext.uoaIdentity,
  },
})

/** Checking the original requester's live reach precedes opening any returned text. */
export const assertDelegationLineageReadable = async (
  prisma: PrismaClient,
  record: AgentDelegation,
  lineage: DelegationLineage,
): Promise<void> => {
  const actor = AuthorizedActionContextSchema.parse(record.actorContext)
  const viewer = await resolveDisclosureViewer(prisma, record.organizationId, record.requestingUserId ?? undefined, {
    agentId: record.requestingUserId ? undefined : actor.actor.actorId,
    uoaIdentity: actor.actionContext.uoaIdentity,
  })
  if (!viewerSatisfiesBasis(lineage.basis, viewer)) {
    throw new Error('The requesting person can no longer read the sources for this assignment.')
  }
}
