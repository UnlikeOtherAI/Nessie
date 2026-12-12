import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { captureSavedActorAuthority, deepCrmArgumentsSha256, prepareSavedActorAuthority,
  QueueRetryAfterError, type HumanAuthorityAdmission, type LiveEntitlements } from '@nessie/runtime'
import { BoardResearchAuthorizationSchema, BoardResearchPolicySchema, TicketChangedStoredConfigSchema,
  TICKET_WORK_LIVE_STATUSES, type AuthorizedActionContext, type BoardResearchAuthorization } from '@nessie/schemas'
import { projectOwningTeamId } from './project-structure.js'
import { canActorEditProjectBoards } from './resource-authority.js'
import { resolveTaskHomeBoard } from './board-placement.js'

type Db = PrismaClient | Prisma.TransactionClient
const record = (raw: unknown): Record<string, unknown> => raw && typeof raw === 'object' && !Array.isArray(raw)
  ? raw as Record<string, unknown> : {}
const same = (left: unknown, right: unknown) => deepCrmArgumentsSha256({ value: left })
  === deepCrmArgumentsSha256({ value: right })
export const sameBoardResearchAuthorization = same

export class BoardResearchAuthorityError extends QueueRetryAfterError {
  readonly fatalToolExecution = true
  constructor(readonly authorityReason: 'missing' | 'revoked' | 'unavailable' | 'changed' | 'local_required') {
    super(`BOARD_RESEARCH_AUTHORITY_${authorityReason.toUpperCase()}`, authorityReason === 'unavailable' ? 30000 : 300000,
      { reason: `board_research_${authorityReason}` })
    this.name = 'BoardResearchAuthorityError'
  }
}

/** Serial company ownership is independent of physical model capacity and a run's thread slot. */
export const lockBoardResearchAgent = async (tx: Prisma.TransactionClient, agentId: string): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`board-research-agent:${agentId}`}, 0))`
}

const toolSelect = { id: true, toolId: true, description: true, inputSchema: true,
  outputSchema: true, metadata: true, transportConfig: true, mcpInstanceId: true,
  mcpInstance: { select: { scopeType: true, scopeId: true, catalogEntry: { select: {
    name: true, visibility: true, integratedProducts: { select: { slug: true } },
  } } } } } satisfies Prisma.ToolRegistryEntrySelect
type Tool = Prisma.ToolRegistryEntryGetPayload<{ select: typeof toolSelect }>

/** Consent pins all provider-owned descriptor data; the normal ToolGrant gate remains independent. */
export const boardResearchToolFingerprint = (tool: Tool): string => deepCrmArgumentsSha256({
  toolId: tool.toolId, description: tool.description, inputSchema: tool.inputSchema,
  outputSchema: tool.outputSchema, metadata: tool.metadata, transportConfig: tool.transportConfig,
  mcpInstanceId: tool.mcpInstanceId,
})

const readTools = async (db: Db, scope: { organizationId: string; teamId: string }, ids: string[]) => {
  const rows = await db.toolRegistryEntry.findMany({ where: { id: { in: ids },
    organizationId: scope.organizationId, handlerKind: 'mcp', enabled: true, status: 'active' }, select: toolSelect })
  if (rows.length !== ids.length || rows.some(row => {
    const instance = row.mcpInstance
    return !instance || instance.scopeType !== 'team' || instance.scopeId !== scope.teamId
      || instance.catalogEntry.name !== 'deep-crm' || instance.catalogEntry.visibility !== 'public'
      || !instance.catalogEntry.integratedProducts.some(product => product.slug === 'deep-crm')
  })) throw new BoardResearchAuthorityError('changed')
  return rows
}

const assertReadbackTools = (tools: Tool[], ids: string[]) => {
  if (ids.some(id => !tools.some(tool => tool.id === id
    && record(record(tool.metadata).mcpToolDescriptorAnnotations).readOnlyHint === true))) {
    throw new BoardResearchAuthorityError('changed')
  }
}

/** Pin the actual saved pickup, follow, completion and instruction scope, independently of authorship. */
export const boardResearchRuleDigest = (config: unknown, targetChannelId: string | null): string => {
  const parsed = TicketChangedStoredConfigSchema.parse(config)
  return deepCrmArgumentsSha256({ targetChannelId, boardId: parsed.boardId, pickup: parsed.pickup,
    onAssignment: parsed.onAssignment, typeIds: parsed.typeIds, endOn: parsed.endOn, follow: parsed.follow,
    instructions: parsed.instructions, boardResearch: parsed.boardResearch })
}

/** The real human opts in. An agent's effective user, editor id or ordinary authorizer cannot do so. */
export const captureBoardResearchAuthorization = async (
  tx: Prisma.TransactionClient,
  input: { actor?: AuthorizedActionContext; organizationId: string; projectId: string;
    boardId: string; researcherAgentId: string; policy: unknown; ruleConfig: unknown; targetChannelId: string | null },
): Promise<BoardResearchAuthorization> => {
  const policy = BoardResearchPolicySchema.parse(input.policy)
  const rule = TicketChangedStoredConfigSchema.parse(input.ruleConfig)
  if (rule.boardId !== input.boardId || !same(rule.boardResearch, policy)) throw new BoardResearchAuthorityError('changed')
  const actor = input.actor
  const teamId = actor?.tenant.teamId ?? actor?.actionContext.teamId
  if (!actor || actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId || actor.actionContext.agentId
    || !teamId || actor.tenant.organizationId !== input.organizationId
    || !actor.actionContext.uoaIdentity?.assuranceCredentialId
    || actor.actionContext.effectiveUserId && actor.actionContext.effectiveUserId !== actor.actor.actorId
    || await projectOwningTeamId(tx, input.projectId) !== teamId) throw new BoardResearchAuthorityError('missing')
  const captured = await captureSavedActorAuthority(tx, { organizationId: input.organizationId,
    teamId, userId: actor.actor.actorId }, actor)
  if (captured.decision.status !== 'allowed' || !captured.origin
    || !await canActorEditProjectBoards(tx, actor, input.projectId)) throw new BoardResearchAuthorityError('revoked')
  await validateBoardResearchScope(tx, { ...input, policy, teamId })
  const tools = await readTools(tx, { organizationId: input.organizationId, teamId }, policy.crmRegistryEntryIds)
  assertReadbackTools(tools, policy.crmReadRegistryEntryIds)
  return BoardResearchAuthorizationSchema.parse({ id: randomUUID(), organizationId: input.organizationId,
    teamId, projectId: input.projectId, boardId: input.boardId, researcherAgentId: input.researcherAgentId,
    origin: captured.origin, policy, ruleDigest: boardResearchRuleDigest(input.ruleConfig, input.targetChannelId),
    fingerprints: Object.fromEntries(tools.map(tool => [tool.id, boardResearchToolFingerprint(tool)])) })
}

const validateBoardResearchScope = async (db: Db, source: Pick<BoardResearchAuthorization,
  'organizationId' | 'teamId' | 'projectId' | 'boardId' | 'researcherAgentId' | 'policy'>): Promise<void> => {
  if (await projectOwningTeamId(db, source.projectId) !== source.teamId) throw new BoardResearchAuthorityError('changed')
  const board = await db.board.findFirst({ where: { id: source.boardId, projectId: source.projectId,
    organizationId: source.organizationId, archivedAt: null, managedSourceId: null,
    project: { deletedAt: null } }, select: { id: true } })
  const agents = await db.agent.findMany({ where: { id: { in: [source.researcherAgentId,
    source.policy.coordinatorAgentId] },
    organizationId: source.organizationId, teamId: source.teamId, deletedAt: null, visibility: 'team',
    systemManaged: false, agentKind: 'shared', ownerUserId: { not: null } }, select: { id: true, localInferenceBindingId: true, provider: true, model: true, ownerUserId: true } })
  if (!board || agents.length !== 2) throw new BoardResearchAuthorityError('changed')
  const researcher = agents.find(agent => agent.id === source.researcherAgentId)
  const binding = researcher?.localInferenceBindingId && researcher.model && researcher.provider === 'local/ollama'
    ? await db.agentLocalInferenceBinding.findFirst({ where: { id: researcher.localInferenceBindingId,
      agentId: researcher.id, organizationId: source.organizationId, scopeUserId: '', status: 'active',
      modelName: researcher.model ?? undefined }, select: { hostId: true } }) : null
  const host = binding ? await db.localInferenceHost.findFirst({ where: { id: binding.hostId,
    organizationId: source.organizationId, custodianUserId: researcher!.ownerUserId!, role: 'local_weights',
    revokedAt: null }, select: { id: true } }) : null
  if (!binding || !host) throw new BoardResearchAuthorityError('local_required')
  const readyColumn = await db.boardColumn.findFirst({ where: { id: source.policy.readyColumnId,
    boardId: source.boardId, category: 'review' }, select: { id: true } })
  const receiving = await db.agentTrigger.findFirst({ where: { id: source.policy.readyTriggerId,
    agentId: source.policy.coordinatorAgentId, type: 'ticket_changed', scopeBoardId: source.boardId,
    scopeProjectId: source.projectId }, select: { config: true } })
  const readyConfig = TicketChangedStoredConfigSchema.safeParse(receiving?.config)
  if (!readyColumn || !readyConfig.success || readyConfig.data.boardResearch
    || !readyConfig.data.pickup?.columnIds.includes(readyColumn.id)) throw new BoardResearchAuthorityError('changed')
}

const preparedSponsor = Symbol('board-research-sponsor')
export type PreparedBoardResearchSponsor = {
  readonly [preparedSponsor]: true
  readonly authorization: BoardResearchAuthorization
  readonly actorContext: AuthorizedActionContext
  consume(db: Db, input: { workId?: string; runId?: string; registryEntryId?: string }): Promise<LiveEntitlements>
}

/** Network preparation re-admits the saved sponsor independently, never as the machine actor. */
export const prepareBoardResearchSponsor = async (
  prisma: PrismaClient, input: { authorization: unknown; triggerId: string }, admission?: HumanAuthorityAdmission,
): Promise<PreparedBoardResearchSponsor> => {
  const parsed = BoardResearchAuthorizationSchema.safeParse(input.authorization)
  if (!parsed.success || parsed.data.origin.actor.actorType !== 'user') throw new BoardResearchAuthorityError('missing')
  const authorization = parsed.data
  if (!admission) throw new BoardResearchAuthorityError('unavailable')
  const authority = await prepareSavedActorAuthority(prisma, { organizationId: authorization.organizationId,
    teamId: authorization.teamId, userId: authorization.origin.actor.actorId, origin: authorization.origin }, admission)
  if (authority.decision.status !== 'allowed' || !authority.actorContext) {
    throw new BoardResearchAuthorityError(authority.decision.status === 'unavailable' ? 'unavailable' : 'revoked')
  }
  const actorContext = authority.actorContext
  return Object.freeze({ [preparedSponsor]: true as const, authorization, actorContext,
    consume: async (db: Db, target: { workId?: string; runId?: string; registryEntryId?: string }) => {
      await db.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${input.triggerId}::uuid FOR SHARE`
      const row = await db.agentTrigger.findFirst({ where: { id: input.triggerId,
        agentId: authorization.researcherAgentId, type: 'ticket_changed', enabled: true, status: 'active',
        scopeBoardId: authorization.boardId, scopeProjectId: authorization.projectId }, select: { config: true,
          targetChannelId: true } })
      const current = BoardResearchAuthorizationSchema.safeParse(record(row?.config).boardResearchAuthorization)
      if (!current.success || !same(current.data, authorization)
        || boardResearchRuleDigest(row!.config, row!.targetChannelId) !== authorization.ruleDigest) {
        throw new BoardResearchAuthorityError('revoked')
      }
      const decision = await authority.consume(db, current.data.origin)
      if (decision.status !== 'allowed') throw new BoardResearchAuthorityError(
        decision.status === 'unavailable' || decision.status === 'expired' ? 'unavailable' : 'revoked')
      if (!await canActorEditProjectBoards(db, actorContext, authorization.projectId)) throw new BoardResearchAuthorityError('revoked')
      await validateBoardResearchScope(db, authorization)
      const work = target.workId ? await db.agentTicketWork.findFirst({ where: { id: target.workId,
        agentId: authorization.researcherAgentId, triggerId: input.triggerId, projectId: authorization.projectId,
        organizationId: authorization.organizationId, status: { in: [...TICKET_WORK_LIVE_STATUSES] },
        task: { archivedAt: null, projectId: authorization.projectId,
          assigneeAgentId: authorization.researcherAgentId } },
      select: { boardResearchAuthorization: true, task: { select: { id: true, projectId: true,
        boardId: true } } } }) : null
      if (target.workId && (!work || !same(work.boardResearchAuthorization, authorization)
        || (await resolveTaskHomeBoard(db, work.task))?.id !== authorization.boardId)) {
        throw new BoardResearchAuthorityError('changed')
      }
      if (target.runId && !await db.run.count({ where: { id: target.runId, ticketWorkId: target.workId,
        agentId: authorization.researcherAgentId, principalUserId: null, cancelRequestedAt: null,
        status: 'running', localInferenceBindingId: { not: null } } })) throw new BoardResearchAuthorityError('changed')
      if (target.registryEntryId) {
        if (!authorization.policy.crmRegistryEntryIds.includes(target.registryEntryId)) throw new BoardResearchAuthorityError('revoked')
        const tools = await readTools(db, authorization, [target.registryEntryId])
        if (authorization.policy.crmReadRegistryEntryIds.includes(target.registryEntryId)) {
          assertReadbackTools(tools, [target.registryEntryId])
        }
        if (boardResearchToolFingerprint(tools[0]!) !== authorization.fingerprints[target.registryEntryId]) {
          throw new BoardResearchAuthorityError('changed')
        }
      }
      return decision.entitlements
    },
  })
}
