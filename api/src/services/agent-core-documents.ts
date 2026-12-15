import {
  ensureCanonicalAgentCore,
  type KnowledgeProvider,
} from '@nessie/knowledge'
import {
  attributionFromActorContext,
  type FileService,
  type LedgerAttribution,
} from '@nessie/runtime'
import {
  isAdminActor,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { buildAgentEntitlementWhere } from '@nessie/team-admin'
import { selectedTeamIdOf } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'

export type AgentCoreMigrationResult = { state: 'active'; estimatedTokens: number }

/**
 * API adapter for the shared, idempotent provisioner. Human-triggered
 * creation, Designer reads and clones all enter with truthful authorship; the
 * worker uses the same provisioner with agent authorship at run admission.
 */
export const migrateLegacyAgentCoreDocuments = async (
  prisma: PrismaClient,
  provider: KnowledgeProvider,
  fileService: FileService,
  input: {
    agentId: string
    attribution: LedgerAttribution
    organizationId: string
    sourceDisclosure?: Partial<Record<
      'identity' | 'working_rules',
      {
        basisScopes?: Array<{ scopeId: string; scopeType: string }>
        disclosureSources?: Array<{ sourceAuthorUserId: string | null; sourceChannelId: string }>
      }
    >>
    userId: string
  },
): Promise<AgentCoreMigrationResult> => {
  await ensureCanonicalAgentCore(prisma, provider, fileService, {
    agentId: input.agentId,
    attribution: input.attribution,
    authorId: input.userId,
    authorType: 'user',
    organizationId: input.organizationId,
    provisionOnly: true,
    sourceDisclosure: input.sourceDisclosure,
    uploaderId: input.userId,
  })
  return { estimatedTokens: 0, state: 'active' }
}

const AGENT_PROVISION_BATCH = 8

/**
 * Repair the required files for the ordinary agents this person can reach.
 * The Finder root calls this before loading its agent-home directory, so an
 * old tenant crosses the same cutover as a newly created agent without putting
 * migration policy inside the route module.
 */
export const provisionVisibleAgentCoreDocuments = async (
  prisma: PrismaClient,
  provider: KnowledgeProvider,
  fileService: FileService,
  input: {
    actorContext: AuthorizedActionContext
    limit: number
  },
): Promise<Array<{ agentId: string | undefined; error: unknown }>> => {
  const { actorContext } = input
  // The same entitlement predicate as the agent directory, without hydrating
  // profiles, message activity, runs or tool calls just to discover that every
  // migration is already complete. Filtering before the bounded take also
  // keeps complete and inaccessible agents from consuming the repair budget.
  const incomplete = await prisma.agent.findMany({
    where: {
      systemManaged: false,
      AND: [buildAgentEntitlementWhere({
        userId: actorContext.actor.actorId,
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        includeUnbound: isAdminActor(actorContext),
      }), { OR: [
        { coreDocumentMigration: { is: null } },
        { coreDocumentMigration: { is: { documentCount: { not: 2 } } } },
      ] }],
    },
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: input.limit,
  })
  const failures: Array<{ agentId: string | undefined; error: unknown }> = []
  for (let index = 0; index < incomplete.length; index += AGENT_PROVISION_BATCH) {
    const batch = incomplete.slice(index, index + AGENT_PROVISION_BATCH)
    const outcomes = await Promise.allSettled(batch.map((agent) =>
      migrateLegacyAgentCoreDocuments(prisma, provider, fileService, {
        agentId: agent.id,
        attribution: attributionFromActorContext(actorContext),
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      })))
    outcomes.forEach((outcome, outcomeIndex) => {
      if (outcome.status === 'rejected') {
        failures.push({ agentId: batch[outcomeIndex]?.id, error: outcome.reason })
      }
    })
  }
  return failures
}
