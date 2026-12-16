import { QueueRetryAfterError, matchesCapturedHumanAuthority, prepareActorHumanAuthority, consumeActorHumanAuthority, type HumanAuthorityAdmission, type LiveEntitlements } from '@nessie/runtime'
import type { AgentDelegation, Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { resolveChannelOwningTeamId } from '@nessie/db'
import {
  DEV_SECTION_SCOPE, insertMessageBasis, insertMessageDisclosureSources, resolveDisclosureViewer, viewerSatisfiesBasis,
} from '@nessie/runtime'
import {
  BasisScopeSchema, PrivateConversationSourceSchema,
  type BasisScope, type PrivateConversationSource,
} from '../execute/disclosure-basis.js'
import { effectiveUserIdOfActor } from '../pa-tools/access.js'

export type DelegationTx = Prisma.TransactionClient
export const TERMINAL_DELEGATION_STATES = ['completed', 'failed', 'cancelled']
export const ACTIVE_DELEGATION_STATES = ['queued', 'working', 'awaiting_input']

/** Only the authorization viewer changes; execution retains its actual actor. */
export const delegationViewerActor = (
  actorContext: AuthorizedActionContext,
): AuthorizedActionContext => {
  const userId = effectiveUserIdOfActor(actorContext)
  if (!userId) throw new Error('A saved specialist assignment requires an authorized requesting person.')
  // The shared gate resolves this subject's live UOA/local entitlements next;
  // a queued role claim grants nothing and is deliberately not reconstructed.
  return { ...actorContext, actor: { ...actorContext.actor, actorType: 'user', actorId: userId, roles: [] } }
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
  privateSources: PrivateConversationSourceSchema.array().parse(
    result ? record.resultPrivateSources : record.briefPrivateSources,
  ),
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
  await insertMessageBasis(tx, {
    basis: input.basis, messageId: message.id, organizationId: input.organizationId,
  })
  await insertMessageDisclosureSources(tx, {
    sources: input.privateSources, messageId: message.id, organizationId: input.organizationId,
  })
  return message
}

/** Rebuild automation authority rather than carrying approval proofs or machine leases. */
export const delegationActor = (
  source: AuthorizedActionContext,
  input: {
    agentId: string; channelId: string; organizationId: string; projectId?: string | null;
    /**
     * The team of the room the work runs in: its project's (a home is in its
     * team's channel root), never a home's hidden system team
     * (docs/standards/team-model.md → "The team is the data boundary").
     */
    teamId?: string | null; taskId?: string; threadId: string
  },
): AuthorizedActionContext => AuthorizedActionContextSchema.parse({
  actor: source.actor,
  tenant: {
    organizationId: input.organizationId, projectId: input.projectId ?? undefined,
    teamId: input.teamId ?? undefined,
    channelId: input.channelId,
  },
  actionContext: {
    requestId: source.actionContext.requestId,
    purpose: 'agent.specialist_delegation',
    agentId: input.agentId, channelId: input.channelId,
    taskId: input.taskId, threadId: input.threadId,
    effectiveUserId: source.actionContext.effectiveUserId
      ?? (source.actor.actorType === 'user' ? source.actor.actorId : undefined),
    uoaIdentity: source.actionContext.uoaIdentity,
    agentCredentialId: source.actionContext.agentCredentialId,
  },
})

export class DelegationReadDenied extends Error {}

/** Checking the original requester's live reach precedes opening any returned text. */
export const assertDelegationLineageReadable = async (
  prisma: PrismaClient,
  record: AgentDelegation,
  lineage: DelegationLineage, deps: { humanAuthority?: HumanAuthorityAdmission;
    sourceActor?: AuthorizedActionContext } = {},
): Promise<void> => {
  const actor = AuthorizedActionContextSchema.parse(record.actorContext)
  let liveEntitlements: LiveEntitlements | undefined
  if (record.requestingUserId && deps.sourceActor) {
    if (!matchesCapturedHumanAuthority(actor, deps.sourceActor)) throw new Error('SPECIALIST_SOURCE_MISMATCH')
    const current = await consumeActorHumanAuthority(prisma, deps.sourceActor)
    if (current.status === 'unavailable' || (current.status === 'expired' && deps.sourceActor.actionContext.uoaIdentity)) {
      throw new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000)
    }
    if (current.status === 'allowed') liveEntitlements = current.entitlements
    else if (current.status !== 'expired') {
      throw new DelegationReadDenied('SPECIALIST_SOURCE_REVOKED')
    }
  } else if (record.requestingUserId && deps.humanAuthority) {
    if (!('$transaction' in prisma)) throw new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000)
    const prepared = await prepareActorHumanAuthority(deps.humanAuthority, delegationViewerActor(actor), {
      minRemainingMs: 20_000,
    })
    if (prepared.decision.status === 'unavailable') throw new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000)
    if (prepared.decision.status !== 'allowed' || !prepared.actorContext) throw new DelegationReadDenied('SPECIALIST_SOURCE_REVOKED')
    const current = await consumeActorHumanAuthority(prisma, prepared.actorContext)
    if (current.status === 'unavailable' || current.status === 'expired') throw new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000)
    if (current.status !== 'allowed') throw new DelegationReadDenied('SPECIALIST_SOURCE_REVOKED')
    liveEntitlements = current.entitlements
  } else if (actor.actionContext.uoaIdentity) throw new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000)
  // Judged in the team of the room the result returns to.
  const returnThread = await prisma.thread.findUnique({
    where: { id: record.returnThreadId },
    select: { channelId: true },
  })
  const teamId = returnThread
    ? await resolveChannelOwningTeamId(prisma, {
      channelId: returnThread.channelId,
      organizationId: record.organizationId,
    })
    : null
  const viewer = await resolveDisclosureViewer(prisma, record.organizationId, record.requestingUserId ?? undefined, {
    agentId: record.requestingUserId ? undefined : actor.actor.actorId,
    teamId,
    requiredScopes: lineage.basis.some(scope => scope.scopeType === DEV_SECTION_SCOPE) ? lineage.basis : undefined,
    uoaIdentity: actor.actionContext.uoaIdentity, liveEntitlements,
  })
  if (!viewerSatisfiesBasis(lineage.basis, viewer)
    || !viewerSatisfiesBasis(lineage.privateSources.map(({ sourceChannelId }) =>
      ({ scopeType: 'channel', scopeId: sourceChannelId })), viewer)) {
    throw new DelegationReadDenied('The requesting person can no longer read the sources for this assignment.')
  }
}

/** Derive only the original effective human through the worker app's admission factory. */
export async function prepareDelegationViewer(context: { actorContext: AuthorizedActionContext;
  humanAuthorityAdmission?: HumanAuthorityAdmission }): Promise<AuthorizedActionContext> {
  const actor = delegationViewerActor(context.actorContext)
  if (!context.humanAuthorityAdmission) {
    if (actor.actionContext.uoaIdentity) throw new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000)
    return actor
  }
  const prepared = await prepareActorHumanAuthority(context.humanAuthorityAdmission, actor, { minRemainingMs: 20_000 })
  if (prepared.decision.status === 'unavailable') throw new QueueRetryAfterError('SPECIALIST_AUTHORITY_UNAVAILABLE', 30_000)
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) throw new DelegationReadDenied('SPECIALIST_SOURCE_REVOKED')
  return prepared.actorContext
}
