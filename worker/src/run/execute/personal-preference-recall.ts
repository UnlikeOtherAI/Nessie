import { channelInTeamWhere, isSelectedTeam } from '@nessie/db'
import { findExplicitPersonalThoughtCandidates, resolveExplicitPersonalThoughtAuthority, originalHumanAuthorId,
  type LiveEntitlements } from '@nessie/runtime'
import { resolveAccessibleScopes, type SearchResult, type ThoughtDisclosureLineage } from '@nessie/memory'
import { privateAgentHomeKey, sharedAgentDmKey, type RunExecuteJobPayload } from '@nessie/schemas'
import { resolveRunTeamId } from '../pa-tools/access.js'
import type { RecallDeps } from './learned-recall.js'
import type { RunContext } from './types.js'
import { isSuppressedMemory } from './memory-lineage.js'

export const MAX_EXPLICIT_PERSONAL_PREFERENCES = 5

/** A current raw-human turn in the canonical one-person ordinary agent home; no inferred private room. */
const ownerHome = async (deps: RecallDeps, context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext'> & { messageId?: string; interactive?: boolean },
  entitlements?: LiveEntitlements) => {
  const actor = payload.actorContext
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : null
  const teamId = actor.tenant.teamId
  if (!userId || actor.tenant.organizationId !== context.channel.organizationId || !isSelectedTeam(teamId)
    || teamId !== resolveRunTeamId({ actorContext: actor, channel: context.channel })
    || payload.interactive !== true || !payload.messageId || context.run.delegationInvocationId
    || context.agent.agentKind === 'personal_assistant' || context.agent.systemManaged || context.agent.systemSlug
    || entitlements?.kind === 'denied' || actor.actionContext.effectiveUserId
      && actor.actionContext.effectiveUserId !== userId) return null
  const [channel, message] = await Promise.all([
    deps.prisma.channel.findFirst({ where: { id: context.channel.id, organizationId: context.channel.organizationId,
      deletedAt: null, type: 'dm', visibility: 'private', ...channelInTeamWhere(teamId, userId),
      agentBindings: { some: { agentId: context.agent.id } } },
    select: { dmKey: true, members: { select: { userId: true } } } }),
    deps.prisma.message.findFirst({ where: { id: payload.messageId, threadId: context.run.threadId, deletedAt: null },
      select: { agentId: true, onBehalfOfUserId: true, role: true, userId: true, metadata: true } }),
  ])
  if (!channel || !message || originalHumanAuthorId(message) !== userId
    || channel.members.length !== 1 || channel.members[0]?.userId !== userId) return null
  const sharedKey = sharedAgentDmKey({ agentId: context.agent.id, organizationId: context.channel.organizationId,
    teamId, userId })
  const privateKey = context.agent.ownerUserId === userId && context.agent.visibility === 'private'
    ? privateAgentHomeKey({ agentId: context.agent.id,
      organizationId: context.channel.organizationId, ownerUserId: userId }) : null
  if (channel.dmKey !== sharedKey && channel.dmKey !== privateKey) return null
  return { agentId: context.agent.id, organizationId: context.channel.organizationId, teamId, userId }
}

/** Keyed personal saves supplement semantic recall without broadening its search or enabling learning. */
export const recallExplicitPersonalPreferences = async (deps: RecallDeps, context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext'> & { messageId?: string; interactive?: boolean },
  entitlements?: LiveEntitlements,
  limit = MAX_EXPLICIT_PERSONAL_PREFERENCES) => {
  const home = await ownerHome(deps, context, payload, entitlements)
  if (!home) return { memories: [], lineages: [], basis: [] }
  const scopes = await resolveAccessibleScopes({ ...home, entitlements, mode: 'personal_assistant' }, deps.searchConfig.pool)
  const scope = { ...home, readableScopeKeys: new Set(scopes.audienceTypes.map((type, i) => `${type}:${scopes.audienceIds[i]}`)) }
  const rows = await findExplicitPersonalThoughtCandidates(deps.prisma, scope)
  const memories: Array<SearchResult & { memoryType: string }> = []
  const lineages: ThoughtDisclosureLineage[] = []
  const basis: Array<{ scopeType: string; scopeId: string }> = []
  for (const row of rows) {
    if (isSuppressedMemory(row.metadata)) continue
    const authority = await resolveExplicitPersonalThoughtAuthority(deps.prisma, scope, row)
    if (!authority) continue
    memories.push({ id: row.id, content: row.content, ownerType: row.ownerType, visibility: row.visibility,
      importance: row.importance, metadata: row.metadata, memoryType: row.memoryType,
      similarity: 1, createdAt: row.createdAt.toISOString(),
      rankPosition: memories.length + 1, retrievalMode: 'lexical' })
    lineages.push({ audienceId: home.userId, audienceType: 'user', thoughtId: row.id, sources: authority.privateSources })
    basis.push(...authority.basis)
    if (memories.length >= Math.min(limit, MAX_EXPLICIT_PERSONAL_PREFERENCES)) break
  }
  return { memories, lineages, basis }
}
