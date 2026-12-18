import { channelInTeamWhere, isSelectedTeam } from '@nessie/db'
import { findExplicitPersonalThoughtCandidates, resolveExplicitPersonalThoughtAuthority, originalHumanAuthorId,
  type ExplicitPersonalThought, type LiveEntitlements } from '@nessie/runtime'
import { resolveAccessibleScopes, type ScopeRef, type SearchResult, type ThoughtDisclosureLineage } from '@nessie/memory'
import { privateAgentHomeKey, sharedAgentDmKey, type RunExecuteJobPayload } from '@nessie/schemas'
import { resolveRunTeamId } from '../pa-tools/access.js'
import type { RecallDeps } from './learned-recall.js'
import type { RunContext } from './types.js'
import { isSuppressedMemory, recallLineageGate } from './memory-lineage.js'
import { runDelegatesToRequestingPerson, type DelegatedRunFacts } from '../delegated-identity.js'
import type { PrivateTodoRecallScope } from './agent-todo-disclosure.js'
import type { PrivateConversationSource } from './disclosure-basis.js'

/** At most this many stated preferences, newest first, and this many saved facts, per recall. */
export const MAX_EXPLICIT_PERSONAL_SAVES = 5

type RecallPayload = Pick<RunExecuteJobPayload, 'actorContext'> & { messageId?: string; interactive?: boolean }
export type PersonalSave = SearchResult & { memoryType: string }

/**
 * Where the asking person is talking to this agent, from structural facts of
 * their own live turn; null when nobody is asking.
 *
 * `home` is a conversation holding exactly one person: the canonical direct
 * chat with an ordinary agent (`ordinary`), or the own home of the person's
 * delegate, the Personal Assistant or a built-in agent (`delegate`). Anything
 * else is a room.
 */
const askingPlace = async (deps: RecallDeps, context: RunContext, payload: RecallPayload,
  delegateHome: boolean, entitlements?: LiveEntitlements) => {
  const actor = payload.actorContext
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : null
  const teamId = actor.tenant.teamId
  if (!userId || actor.tenant.organizationId !== context.channel.organizationId || !isSelectedTeam(teamId)
    || teamId !== resolveRunTeamId({ actorContext: actor, channel: context.channel })
    || payload.interactive !== true || !payload.messageId || context.run.delegationInvocationId
    || entitlements?.kind === 'denied' || actor.actionContext.effectiveUserId
      && actor.actionContext.effectiveUserId !== userId) return null
  const [channel, message] = await Promise.all([
    deps.prisma.channel.findFirst({ where: { id: context.channel.id, organizationId: context.channel.organizationId,
      deletedAt: null, ...channelInTeamWhere(teamId), agentBindings: { some: { agentId: context.agent.id } } },
    select: { dmKey: true, type: true, visibility: true, members: { select: { userId: true }, take: 2 } } }),
    deps.prisma.message.findFirst({ where: { id: payload.messageId, threadId: context.run.threadId, deletedAt: null },
      select: { agentId: true, onBehalfOfUserId: true, role: true, userId: true, metadata: true } }),
  ])
  if (!channel || !message || originalHumanAuthorId(message) !== userId) return null
  const alone = channel.type === 'dm' && channel.visibility === 'private'
    && channel.members.length === 1 && channel.members[0]?.userId === userId
  const ordinaryKeys = [sharedAgentDmKey({ agentId: context.agent.id, organizationId: context.channel.organizationId,
    teamId, userId }), ...(context.agent.ownerUserId === userId && context.agent.visibility === 'private'
    ? [privateAgentHomeKey({ agentId: context.agent.id, organizationId: context.channel.organizationId,
      ownerUserId: userId })] : [])]
  const ordinary = context.agent.agentKind !== 'personal_assistant' && !context.agent.systemManaged
    && !context.agent.systemSlug && channel.dmKey !== null && ordinaryKeys.includes(channel.dmKey)
  return {
    home: !alone ? null : delegateHome ? 'delegate' as const : ordinary ? 'ordinary' as const : null,
    isPublic: channel.visibility === 'public',
    owner: { agentId: context.agent.id, organizationId: context.channel.organizationId, teamId, userId },
  }
}

const asResult = (row: ExplicitPersonalThought, rank: number): PersonalSave => ({
  id: row.id, content: row.content, ownerType: row.ownerType, visibility: row.visibility,
  importance: row.importance, metadata: row.metadata, memoryType: row.memoryType,
  similarity: 1, createdAt: row.createdAt.toISOString(), rankPosition: rank, retrievalMode: 'lexical',
})

/** The saves of one kind this person may still open through every original source, newest first. */
const readableSaves = async (deps: RecallDeps, input: {
  category: 'fact' | 'preference'; entitlements?: LiveEntitlements; sourceChannelId?: string
  owner: { agentId: string; organizationId: string; teamId: string; userId: string }
}) => {
  const rows = (await findExplicitPersonalThoughtCandidates(
    deps.prisma, { ...input.owner, readableScopeKeys: new Set() },
    { category: input.category, sourceChannelId: input.sourceChannelId },
  )).filter(row => !isSuppressedMemory(row.metadata))
  // Most turns hold none, and then the person's reach is never resolved.
  if (rows.length === 0) return []
  const scopes = await resolveAccessibleScopes(
    { ...input.owner, entitlements: input.entitlements, mode: 'personal_assistant' }, deps.searchConfig.pool)
  const scope = { ...input.owner,
    readableScopeKeys: new Set(scopes.audienceTypes.map((type, i) => `${type}:${scopes.audienceIds[i]}`)) }
  const saves = []
  for (const row of rows) {
    const authority = await resolveExplicitPersonalThoughtAuthority(deps.prisma, scope, row)
    if (authority) saves.push({ row, authority })
  }
  return saves
}

/** One preference a run takes, and exactly what it brings into the run's sources. */
export type StatedPreference = { memory: PersonalSave; basis: ScopeRef[]; sources: PrivateConversationSource[] }

/**
 * How the person asking has told this agent they want to be answered, read by
 * key and never ranked against the question: "shorter answers, please" is about
 * every later reply, and no question resembles it.
 *
 * One said in this same conversation is this conversation's own history read
 * again: everyone here could read it, so it brings in only what its turn and
 * the run that saved it carried, plus the room itself when it is not public,
 * as any transcript turn does. One said elsewhere is the person's own, so it is
 * taken only where they are alone with the agent, with their scope. The run's
 * own recall floor still judges what each would bring in, so a preference never
 * shuts a write or narrows who may read a reply
 * (docs/standards/agent-memories.md, "How a person wants to be answered").
 */
export const recallStatedPreferences = async (deps: RecallDeps, context: RunContext, payload: RecallPayload,
  options: {
    entitlements?: LiveEntitlements
    facts: DelegatedRunFacts
    holdsProjectWriteTools: boolean
    limit?: number
    privateTodoScope?: PrivateTodoRecallScope
  }): Promise<StatedPreference[]> => {
  const place = await askingPlace(deps, context, payload, runDelegatesToRequestingPerson(options.facts),
    options.entitlements)
  if (!place) return []
  const { holdsProjectWriteTools, privateTodoScope } = options
  // Nobody else reads an ordinary one-person chat, so without a write to protect nothing is refused there.
  const gate = place.home === 'ordinary' && !holdsProjectWriteTools && !privateTodoScope ? null
    : recallLineageGate(options.facts, context, holdsProjectWriteTools, { privateTodoScope })
  const here = context.channel.id
  const saves = await readableSaves(deps, { category: 'preference', owner: place.owner,
    entitlements: options.entitlements, ...(place.home ? {} : { sourceChannelId: here }) })
  const taken: StatedPreference[] = []
  for (const { row, authority } of saves) {
    const saidHere = row.channelId === here
      && authority.privateSources.every(source => source.sourceChannelId === here)
    const basis = saidHere ? authority.carried.filter(scope => scope.scopeType !== 'channel' || scope.scopeId !== here)
      : authority.basis
    const sources = saidHere && place.isPublic ? [] : authority.privateSources
    if (!saidHere && !place.home) continue
    if (gate && !gate(basis, sources)) continue
    taken.push({ memory: asResult(row, taken.length + 1), basis, sources })
    if (taken.length >= Math.min(options.limit ?? MAX_EXPLICIT_PERSONAL_SAVES, MAX_EXPLICIT_PERSONAL_SAVES)) break
  }
  return taken
}

/** Facts the person had this agent save in their one-person chat: they supplement the ranked search. */
export const recallExplicitPersonalFacts = async (deps: RecallDeps, context: RunContext, payload: RecallPayload,
  entitlements?: LiveEntitlements, limit = MAX_EXPLICIT_PERSONAL_SAVES) => {
  const memories: PersonalSave[] = []
  const lineages: ThoughtDisclosureLineage[] = []
  const basis: ScopeRef[] = []
  const place = await askingPlace(deps, context, payload, false, entitlements)
  if (place?.home !== 'ordinary') return { memories, lineages, basis }
  const saves = await readableSaves(deps, { category: 'fact', entitlements, owner: place.owner })
  for (const { row, authority } of saves.slice(0, Math.min(limit, MAX_EXPLICIT_PERSONAL_SAVES))) {
    memories.push(asResult(row, memories.length + 1))
    lineages.push({ audienceId: place.owner.userId, audienceType: 'user', thoughtId: row.id,
      sources: authority.privateSources })
    basis.push(...authority.basis)
  }
  return { memories, lineages, basis }
}
