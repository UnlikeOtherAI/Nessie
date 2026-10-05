import { Prisma, type PrismaClient } from '@prisma/client'
import { parseAgentId, parseChannelId, parseThreadId, globalAgentHomeKey } from '@nessie/schemas'

import {
  acquireAgentToolPolicyLock,
  assertGenericAgentToolPolicyInput,
  mergeGenericAgentToolPolicy,
} from './agent-tool-policy-core.js'
import { writeAgentFinancialBoundary } from './agent-financial-boundary.js'
import { ensureDefaultThread, loadTeamProjectScope } from './channel-records.js'
import {
  listGlobalAgentBlueprints,
  resolveGlobalAgentModel,
  type GlobalAgentBlueprint,
} from './global-agent-blueprints.js'
import { ensureSystemTeam } from './system-teams.js'

/**
 * Turning a global-agent blueprint into rows: one system-managed `Agent` per
 * organisation plus one private home DM per person.
 *
 * This is `ensurePersonalAssistantAgent` with the discriminator fixed: advisory
 * lock → find by `(organizationId, systemSlug)` → create or update in place,
 * with the tool policy merged under the per-agent policy lock after re-reading
 * the row, so a targeted grant committed between the org-level lookup and the
 * write is never clobbered.
 *
 * The agent tuple is `(systemManaged, shared, dm_only, act_as_requesting_user)`
 * — the fourth combination `agents_system_managed_invariants_chk` already
 * sanctions (migration 20260902170000). No new CHECK is added for it.
 */

const GLOBAL_AGENT_KIND = 'shared' as const
const GLOBAL_AGENT_CHANNEL_TYPE = 'system_agent' as const
const GLOBAL_AGENT_DELEGATION_MODE = 'act_as_requesting_user' as const
// A global agent is bindable to ordinary channels (`isChannelBindableAgent`),
// so the row must not claim `dm_only` — that is the storage-level statement
// "this agent lives only in a per-user private DM", which is the Personal
// Assistant's and an external product's shape, not this one. `delegationMode`
// stays `act_as_requesting_user` and means exactly what it always did: the
// surface condition (`isGlobalAgentHomeSurface`) is what decides where that
// delegation is exercised, and a shared room is not it.
const GLOBAL_AGENT_SURFACE_POLICY = 'shared' as const
const GLOBAL_AGENT_SYSTEM_TEAM_NAME = 'Global Agent System'

export type GlobalAgentBootstrapInput = {
  blueprint: GlobalAgentBlueprint
  organizationId: string
  /** The real team the home is in: one home per person per team. */
  teamId: string
  userId: string
}

export type GlobalAgentBootstrapResult = {
  agentId: string
  channelId: string
  threadId: string
}

const buildGlobalAgentData = (
  organizationId: string,
  blueprint: GlobalAgentBlueprint,
  toolPolicy: Record<string, boolean>,
): Prisma.AgentUncheckedCreateInput => {
  const { model, provider } = resolveGlobalAgentModel(blueprint)
  return {
    agentKind: GLOBAL_AGENT_KIND,
    delegationMode: GLOBAL_AGENT_DELEGATION_MODE,
    effort: blueprint.effort,
    model,
    name: blueprint.name,
    organizationId,
    provider,
    role: blueprint.role,
    surfacePolicy: GLOBAL_AGENT_SURFACE_POLICY,
    systemManaged: true,
    todosEnabled: true,
    systemSlug: blueprint.slug,
    systemPrompt: blueprint.buildSystemPrompt({ organizationId }),
    toolPolicy,
    ...(blueprint.runLimits ? { runLimits: blueprint.runLimits } : {}),
  }
}

export const ensureGlobalAgent = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  blueprint: GlobalAgentBlueprint,
  organizationId: string,
): Promise<string> => {
  const ensure = async (tx: Prisma.TransactionClient): Promise<string> => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtext(${organizationId}),
        hashtext(${`global_agent:${blueprint.slug}`})
      )
    `

    const existing = await tx.agent.findFirst({
      where: { organizationId, systemSlug: blueprint.slug },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })

    if (existing) {
      await acquireAgentToolPolicyLock(tx, existing.id)
      // Re-read under the shared per-agent policy lock: a targeted grant may
      // have committed after the org-level bootstrap lookup above.
      const current = await tx.agent.findUniqueOrThrow({
        where: { id: existing.id },
        select: { avatarBackgroundColor: true, id: true, toolPolicy: true },
      })
      const toolPolicy = await mergeGenericAgentToolPolicy(
        tx,
        current.toolPolicy,
        blueprint.toolPolicy,
      )
      const agent = await tx.agent.update({
        where: { id: existing.id },
        data: {
          ...buildGlobalAgentData(organizationId, blueprint, toolPolicy),
          // Never overwrite a colour already chosen for a generated portrait;
          // the blueprint value is only ever a first value.
          ...(current.avatarBackgroundColor === null && blueprint.avatarBackgroundColor
            ? { avatarBackgroundColor: blueprint.avatarBackgroundColor }
            : {}),
        },
        select: { id: true },
      })
      return withBlueprintBoundary(tx, blueprint, agent.id)
    }

    // Vendor config passes the same protected-key gate as user input: a
    // blueprint cannot smuggle an explicit-grant key either.
    await assertGenericAgentToolPolicyInput(tx, blueprint.toolPolicy)
    const agent = await tx.agent.create({
      data: {
        ...buildGlobalAgentData(organizationId, blueprint, blueprint.toolPolicy),
        ...(blueprint.avatarBackgroundColor
          ? { avatarBackgroundColor: blueprint.avatarBackgroundColor }
          : {}),
      },
      select: { id: true },
    })
    return withBlueprintBoundary(tx, blueprint, agent.id)
  }
  return '$transaction' in prisma ? prisma.$transaction(ensure) : ensure(prisma)
}

/**
 * A blueprint's drafts-only boundary, re-asserted at every boot through the
 * one writer (docs/standards/financial-boundary.md). A blueprint that names
 * none writes nothing: the row keeps the database default when it is created,
 * and an existing `drafts_only` row is never written back to `none`.
 */
const withBlueprintBoundary = async (
  tx: Prisma.TransactionClient,
  blueprint: GlobalAgentBlueprint,
  agentId: string,
): Promise<string> => {
  if (blueprint.financialBoundary === 'drafts_only') {
    await writeAgentFinancialBoundary(tx, { agentId, boundary: 'drafts_only' })
  }
  return parseAgentId(agentId)
}

/**
 * The per-user home DM. Membership is forcibly reduced to the one encoded user
 * inside a single transaction: the deferred `channel_members` trigger checks at
 * commit, so the upsert and the removal of stale members must share one.
 */
export const ensureGlobalAgentChannel = async (
  prisma: PrismaClient,
  input: {
    blueprint: GlobalAgentBlueprint
    organizationId: string
    /** The hidden system team under the team's channel root. */
    systemTeamId: string
    /** The real team the home is in. */
    teamId: string
    userId: string
  },
): Promise<string> => {
  const dmKey = globalAgentHomeKey({
    organizationId: input.organizationId,
    slug: input.blueprint.slug,
    teamId: input.teamId,
    userId: input.userId,
  })
  // A global-agent home is a system surface with no caller-selected project:
  // it hangs from the system team, under the team's channel root.
  const teamProject = await loadTeamProjectScope(prisma, {
    organizationId: input.organizationId,
    teamId: input.systemTeamId,
  })
  if (!teamProject) {
    throw new Error('GLOBAL_AGENT_TEAM_NOT_IN_ORGANIZATION')
  }

  const channelData = {
    // Bootstrap repairs its own DM: nothing legitimate archives or deletes a
    // system DM (`canModifyChannel` refuses both), so either stamp is
    // collateral — a project deletion took the whole seed project's channels
    // with it once — and would otherwise hide the one doorway a person has to
    // this agent.
    archivedAt: null,
    deletedAt: null,
    label: input.blueprint.name,
    organizationId: input.organizationId,
    projectId: teamProject.projectId,
    systemChannelType: GLOBAL_AGENT_CHANNEL_TYPE,
    teamId: input.systemTeamId,
    type: 'dm' as const,
    visibility: 'private' as const,
  }

  const reduceToSoleMember = async (
    tx: Prisma.TransactionClient,
    channelId: string,
  ): Promise<void> => {
    await tx.channelMember.upsert({
      where: { channelId_userId: { channelId, userId: input.userId } },
      create: { channelId, userId: input.userId, role: 'owner' },
      update: { role: 'owner' },
    })
    await tx.channelMember.deleteMany({
      where: { channelId, userId: { not: input.userId } },
    })
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const channel = await tx.channel.upsert({
        where: { dmKey },
        create: {
          ...channelData,
          dmKey,
          members: { create: { userId: input.userId, role: 'owner' } },
        },
        update: channelData,
        select: { id: true },
      })
      await reduceToSoleMember(tx, channel.id)
      return parseChannelId(channel.id)
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const fallback = await prisma.channel.findUnique({
        where: { dmKey },
        select: { id: true },
      })
      if (!fallback) {
        throw error
      }
      return await prisma.$transaction(async (tx) => {
        await tx.channel.update({ where: { id: fallback.id }, data: channelData })
        await reduceToSoleMember(tx, fallback.id)
        return parseChannelId(fallback.id)
      })
    }
    throw error
  }
}

/**
 * The home binding is written directly, not through `bindAgentToChannel` — the
 * same sanctioned bootstrap bypass `ensurePersonalAssistantBinding` and the
 * private-agent home use. That chokepoint refuses every system channel, which
 * is exactly the rule that keeps a *second* agent out of this DM.
 */
export const ensureGlobalAgentBinding = async (
  prisma: PrismaClient,
  input: { agentId: string; channelId: string },
): Promise<void> => {
  await prisma.agentBinding.createMany({
    data: [{ agentId: input.agentId, channelId: input.channelId }],
    skipDuplicates: true,
  })
}

export const ensureGlobalAgentBootstrap = async (
  prisma: PrismaClient,
  input: GlobalAgentBootstrapInput,
): Promise<GlobalAgentBootstrapResult> => {
  const systemTeamId = await ensureSystemTeam(prisma, {
    lockKey: 'global_agent_system_team',
    name: GLOBAL_AGENT_SYSTEM_TEAM_NAME,
    organizationId: input.organizationId,
    teamId: input.teamId,
  })
  const agentId = await ensureGlobalAgent(prisma, input.blueprint, input.organizationId)
  const channelId = await ensureGlobalAgentChannel(prisma, {
    blueprint: input.blueprint,
    organizationId: input.organizationId,
    systemTeamId,
    teamId: input.teamId,
    userId: input.userId,
  })
  const threadId = await ensureDefaultThread(prisma, channelId)
  await ensureGlobalAgentBinding(prisma, { agentId, channelId })

  return { agentId, channelId, threadId: parseThreadId(threadId) }
}

export class GlobalAgentBootstrapFailures extends Error {
  override readonly name = 'GlobalAgentBootstrapFailures'

  constructor(readonly failures: readonly { blueprintSlug: string; cause: unknown }[]) {
    super(
      `global agent bootstrap failed for: ${
        failures.map((failure) => failure.blueprintSlug).join(', ')
      }`,
    )
  }
}

/**
 * Every registered global agent, ensured for one person in one team.
 * Idempotent and cheap enough to run wherever the Personal Assistant's own
 * bootstrap runs (login, provisioning) — the sidebar DM row is a discovery
 * surface and should simply be there.
 *
 * Each blueprint is ensured independently, and a failure is collected rather
 * than thrown at once. The loop used to abort on the first one, and its only
 * caller (`attemptGlobalAgentsBootstrap`) swallows what it throws by design —
 * so one blueprint that could not be provisioned silently withheld every
 * blueprint AFTER it, for as long as the cause lasted. That is invisible from
 * the outside and reads as "this global agent does not exist here": the Agents
 * page's Global tab, the DM address book and the identity directory all list
 * the tier from the rows, so a row nobody ever wrote is a capability nobody can
 * reach. Whatever is ensurable is ensured; the rest is reported together.
 */
export const ensureGlobalAgentsForUser = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string },
): Promise<GlobalAgentBootstrapResult[]> => {
  const results: GlobalAgentBootstrapResult[] = []
  const failures: { blueprintSlug: string; cause: unknown }[] = []
  for (const blueprint of listGlobalAgentBlueprints()) {
    try {
      results.push(await ensureGlobalAgentBootstrap(prisma, { ...input, blueprint }))
    } catch (error) {
      failures.push({ blueprintSlug: blueprint.slug, cause: error })
    }
  }
  if (failures.length > 0) {
    throw new GlobalAgentBootstrapFailures(failures)
  }
  return results
}
