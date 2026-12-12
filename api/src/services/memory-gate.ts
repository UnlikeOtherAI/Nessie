import type { PrismaClient } from '@prisma/client'
import { resolveAccessibleScopes } from '@nessie/memory'
import { resolveAgentEditAuthority, resolveAgentActorEntitlements, type LiveEntitlements } from '@nessie/runtime'
import type { AuthorizedActionContext, RememberCohort, UoaSessionIdentity } from '@nessie/schemas'

/** The pg surface `resolveAccessibleScopes` reads through. */
export type MemoryGatePool = Parameters<typeof resolveAccessibleScopes>[1]

/**
 * The places a person may open in their selected team, as source scope keys
 * (`channel:<id>`, `project:<id>`, `team:<id>`, `organization:<id>`,
 * `user:<id>`).
 *
 * This is the one memory gate (docs/standards/disclosure-boundaries.md, "The
 * budget"): the scope resolver the recall entry point (`recallMemories`)
 * runs, asked as the person themselves — the reach a `memory_search` they ask
 * their own assistant for has: the channels they may open (public ones in the
 * team included, rule 6), their team and projects, the organisation, and
 * their own. It is resolved inside the selected team only, so another team's
 * places never appear (docs/standards/team-model.md, "The team is the data
 * boundary"). The Memories view sends exactly this to the memory service as
 * `filters.scopeKeys`, and the source-authorize callback answers from it, so a
 * person sees and changes only memories whose every source they may open.
 */
export const resolveMemoryReadableScopeKeys = async (
  prisma: PrismaClient,
  pool: MemoryGatePool,
  input: {
    agentId: string
    sourceActor?: AuthorizedActionContext
    entitlements?: LiveEntitlements
    organizationId: string
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    userId: string
  },
): Promise<string[]> => {
  const entitlements = input.entitlements ?? await resolveAgentActorEntitlements(prisma, {
    sourceActor: input.sourceActor, teamId: input.teamId,
    organizationId: input.organizationId,
    uoaIdentity: input.uoaIdentity,
    userId: input.userId,
  })
  const scopes = await resolveAccessibleScopes({
    agentId: input.agentId,
    entitlements,
    mode: 'personal_assistant',
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.userId,
  }, pool)
  return [...new Set(scopes.audienceTypes.map((type, index) => `${type}:${scopes.audienceIds[index]}`))]
}

/**
 * Whether a memory's sources all lie in the readable places. A source with no
 * scope key is unknown and never does, and a memory with no source at all is
 * nobody's to open (rule 5: unknown ownership grants nobody access).
 */
export const sourcesReadable = (
  sources: readonly { scopeKey?: string }[],
  readable: ReadonlySet<string>,
): boolean => sources.length > 0
  && sources.every((source) => source.scopeKey !== undefined && readable.has(source.scopeKey))

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The agent row the agent page's Save authority judges, or null when it is not this organisation's. */
export const loadMemoryAgent = async (prisma: PrismaClient, organizationId: string, agentId: string) =>
  UUID.test(agentId)
    ? prisma.agent.findFirst({
      select: {
        id: true, memoryEnabled: true, organizationId: true, ownerUserId: true, systemManaged: true, visibility: true,
      },
      where: { deletedAt: null, id: agentId, organizationId },
    })
    : null

/**
 * Who may change the agent's memory: its switch, and the memories shared
 * with its team. The agent page's Save authority (`resolveAgentEditAuthority`)
 * — no memory-specific permission.
 */
export const resolveMemoryAgentAuthority = async (
  prisma: PrismaClient,
  input: {
    agentId: string
    sourceActor?: AuthorizedActionContext
    entitlements?: LiveEntitlements
    organizationId: string
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    userId: string
  },
): Promise<{ canEdit: boolean; refusal: string | null }> => {
  const agent = await loadMemoryAgent(prisma, input.organizationId, input.agentId)
  if (!agent) return { canEdit: false, refusal: 'This agent is not in your organisation.' }
  const authority = await resolveAgentEditAuthority(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    sourceActor: input.sourceActor,
    userId: input.userId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
  }, agent, input.entitlements)
  return { canEdit: authority.canEdit, refusal: authority.canEdit ? null : authority.refusal?.message ?? null }
}

/**
 * Whether the person may edit or forget a memory of this cohort through this
 * agent. Their own personal memory — team-wide or this agent's — is theirs;
 * a memory shared with the team needs the agent's Save authority and must be
 * this agent's (another agent's lesson is changed through that agent). Either
 * way it must be this organisation's and team's, by UOA reference.
 */
export const memoryCohortWritable = async (
  cohort: RememberCohort,
  input: {
    agentId: string
    agentAuthority: () => Promise<{ canEdit: boolean }>
    identity: Pick<UoaSessionIdentity, 'organizationId' | 'subject' | 'teamId'>
  },
): Promise<boolean> => {
  if (cohort.organizationId !== input.identity.organizationId || cohort.teamId !== input.identity.teamId) return false
  if (cohort.scope === 'personal') {
    return cohort.subject === input.identity.subject && (cohort.agentId === null || cohort.agentId === input.agentId)
  }
  return cohort.agentId === input.agentId && (await input.agentAuthority()).canEdit
}
