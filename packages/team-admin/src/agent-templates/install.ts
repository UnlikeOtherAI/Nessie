import type { Agent, PrismaClient } from '@prisma/client'
import { ensureCanonicalAgentCore, type KnowledgeProvider, type PortableAgentSkillPolicy } from '@nessie/knowledge'
import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import {
  modelTierRank,
  type AgentModelTier,
  type AgentPackage,
  type AgentPackageAgent,
  type AgentPackageLevel,
  type AuthorizedActionContext,
  type ModelLevelAccess,
} from '@nessie/schemas'

import { generateAvatarForNewAgent, generatedAvatarFields } from '../agent-avatar-generation.js'
import { resolveAgentAvatarStyleSafely } from '../agent-avatar-style.js'
import { AGENT_MANAGEMENT_ERROR_CODES, AgentManagementError, createAgentRecord } from '../agent-create.js'
import { listAdmittedModelTiers, type AgentModelTierSources } from '../agent-model-tier-admission.js'
import { upsertAgentSpecialist } from '../agent-specialists.js'
import { auditAgentStoreMutation } from '../agent-store/audit.js'
import { removeUnfinishedAgentInstall } from '../agent-store/install/cleanup.js'
import { toolPolicyKeepingCategories } from '../category-tool-policy.js'
import { isModelLevelAdmin } from '../model-level-access.js'

/*
 * Making the agents of a package (docs/standards/agent-templates.md →
 * "Installing a package"). One function behind a hire from the store and a
 * ready-made sub-agent added to an agent: the lead, every agent below it and
 * every link between them are made together, or none of them is. Each is an
 * ordinary agent through `createAgentRecord` and each link an ordinary
 * relationship through `upsertAgentSpecialist`, so nothing a package makes is
 * a new kind of thing, and no package ever grants an explicit-grant tool.
 */

export type AgentPackageInstallDeps = {
  files: FileService
  knowledge: KnowledgeProvider
  /** Where the levels this team's agents are offered are read from. */
  models: AgentModelTierSources
  avatarGeneration?: Omit<Parameters<typeof generateAvatarForNewAgent>[0],
    'actorContext' | 'agent' | 'fileService' | 'style'>
}

/** An agent a package made, with what its portrait is drawn from. */
export type PackageAgent = {
  homeChannelId: string | null
  id: string
  member: AgentPackageAgent
  name: string
}

/** Thrown when a member cannot be made because its name is another agent's. */
export class AgentPackageNameTakenError extends Error {
  override readonly name = 'AgentPackageNameTakenError'
  constructor(readonly agentName: string) {
    super(`This team already has an agent named ${agentName}.`)
  }
}

/**
 * The cheapest level a person may put an agent on: the lowest offered level
 * that is open to them. Undefined when none is, which leaves the agent on the
 * default level like any agent created without a choice. `isAdmin` is asked at
 * most once, and only when a level is for admins.
 */
export const lowestChoosableTier = async (
  offered: ReadonlyArray<{ access: ModelLevelAccess; tier: AgentModelTier }>,
  isAdmin: () => Promise<boolean>,
): Promise<AgentModelTier | undefined> => {
  let admin: boolean | undefined
  for (const offer of [...offered].sort((a, b) => modelTierRank(a.tier) - modelTierRank(b.tier))) {
    if (offer.access === 'everyone') return offer.tier
    if (offer.access !== 'admins') continue
    admin ??= await isAdmin()
    if (admin) return offer.tier
  }
  return undefined
}

/**
 * The level a package asks for, as this person may choose it. `lowest` is the
 * cheapest they may choose; a named level is used only when it is theirs to
 * choose. Anything else leaves the default level: a package states a wish and
 * never lifts an agent past what its hirer could pick themselves.
 */
export const packageAgentTier = async (
  prisma: PrismaClient,
  models: AgentModelTierSources,
  actor: AuthorizedActionContext,
  teamId: string | null,
  level: AgentPackageLevel | undefined,
): Promise<AgentModelTier | undefined> => {
  if (!level) return undefined
  const organizationId = actor.tenant.organizationId
  const offers = await listAdmittedModelTiers(prisma, { ...models, organizationId, teamId })
  const isAdmin = () => isModelLevelAdmin(prisma, {
    organizationId, sourceActor: actor, teamId, userId: actor.actor.actorId,
  })
  if (level === 'lowest') return lowestChoosableTier(offers.tiers, isAdmin)
  const offer = offers.tiers.find((candidate) => candidate.tier === level)
  if (offer?.access === 'everyone') return level
  return offer?.access === 'admins' && await isAdmin() ? level : undefined
}

/** Every published skill as usual, and the agent's own read at the start of every task. */
export const packageSkillPolicy = (member: AgentPackageAgent): PortableAgentSkillPolicy | undefined =>
  member.skill ? { mode: 'all_published', selections: [{ loadMode: 'always', slug: member.skill }] } : undefined

/** The plain name, then the lead's beside it: a team's agent names are unique. */
export const packageNameCandidates = (name: string, beside: string): string[] => {
  const withLead = `${name} (${beside.trim().slice(0, 60)})`
  return [name, withLead, ...[2, 3, 4, 5].map((number) => `${withLead} ${number}`)]
}

/** The marker of a member below its lead, so a team's members can be told from agents that only share a name. */
export const packageMemberMarker = (key: string, memberId: string): string => `${key}/${memberId}`

export type PackageAgentSpec = {
  member: AgentPackageAgent
  /** The lead of a store package that declares it; never an agent below it. */
  membersMayStartChat?: boolean
  /** The names to try, in order. */
  names: readonly string[]
  recruitKey?: string
  subAgentTemplate?: string
  teamId: string | null
  visibility: Agent['visibility']
}

/** One agent of a package; null when every name it may take is another agent's. */
const createPackageAgent = async (
  prisma: PrismaClient,
  deps: AgentPackageInstallDeps,
  actor: AuthorizedActionContext,
  spec: PackageAgentSpec,
): Promise<PackageAgent | null> => {
  const { member } = spec
  const modelTier = await packageAgentTier(prisma, deps.models, actor, spec.teamId, member.level)
  const toolPolicy = member.toolCategories ? toolPolicyKeepingCategories(member.toolCategories) : undefined
  const skillPolicy = packageSkillPolicy(member)
  for (const name of spec.names) {
    try {
      const agent = await createAgentRecord(prisma, {
        sourceActor: actor,
        agentKind: 'shared',
        ...(modelTier ? { modelTier } : {}),
        name,
        organizationId: actor.tenant.organizationId,
        ownerUserId: actor.actor.actorId,
        ...(actor.tenant.projectId ? { projectId: actor.tenant.projectId } : {}),
        ...(spec.recruitKey ? { recruitKey: spec.recruitKey } : {}),
        role: member.role,
        ...(skillPolicy ? { skillPolicy } : {}),
        // The two columns seed AGENTS.md and personality.md, as a form-made agent's do.
        ...(member.personality ? { speakingStyle: member.personality } : {}),
        ...(spec.membersMayStartChat ? { membersMayStartChat: true } : {}),
        ...(spec.subAgentTemplate ? { subAgentTemplate: spec.subAgentTemplate } : {}),
        systemPrompt: member.instructions,
        ...(spec.teamId ? { teamId: spec.teamId } : {}),
        ...(toolPolicy ? { toolPolicy } : {}),
        visibility: spec.visibility,
      })
      return { homeChannelId: agent.homeChannelId ?? null, id: agent.id, member, name: agent.name }
    } catch (error) {
      const taken = error instanceof AgentManagementError
        && error.code === AGENT_MANAGEMENT_ERROR_CODES.NAME_CONFLICT
      if (!taken) throw error
    }
  }
  return null
}

export type InstalledAgentPackage = {
  lead: PackageAgent
  /** Every agent below the lead, in the order they were made. */
  members: PackageAgent[]
}

/**
 * Makes a package's whole team. Null when the lead could not be made because
 * its name (or, for a store hire, its key) is already taken: nothing was
 * created, and the caller says which it was. `afterTeam` runs once the team
 * exists and before it is kept, so a ready-made sub-agent that cannot be
 * connected to the agent it was added to leaves nothing behind.
 */
export const installAgentPackage = async (
  prisma: PrismaClient,
  deps: AgentPackageInstallDeps,
  actor: AuthorizedActionContext,
  input: {
    afterTeam?: (lead: PackageAgent) => Promise<void>
    /** Extra fields of each agent's `agent.created` audit entry. */
    audit?: Record<string, string>
    lead: Omit<PackageAgentSpec, 'member'>
    pkg: AgentPackage
  },
): Promise<InstalledAgentPackage | null> => {
  const { pkg } = input
  const organizationId = actor.tenant.organizationId
  const attribution = attributionFromActorContext(actor)
  const staged = new Set<string>()
  const files: FileService = {
    ...deps.files,
    store: async (...args) => {
      const stored = await deps.files.store(...args)
      staged.add(stored.attachment.id)
      return stored
    },
  }
  const memberOf = (id: string) => pkg.agents.find((agent) => agent.id === id) as AgentPackageAgent
  const created: PackageAgent[] = []
  try {
    // What the package says about its lead is what the hire makes: a store
    // package's `membersMayStartChat` (docs/standards/agent-templates.md).
    const lead = await createPackageAgent(prisma, deps, actor, {
      ...input.lead, member: memberOf(pkg.lead),
      ...(pkg.placement === 'store' && pkg.membersMayStartChat ? { membersMayStartChat: true } : {}),
    })
    if (!lead) return null
    created.push(lead)

    // Breadth-first from the lead: each link's coordinator exists before its sub-agent is made.
    const made = new Map<string, PackageAgent>([[pkg.lead, lead]])
    const queue = [pkg.lead]
    for (let from = queue.shift(); from !== undefined; from = queue.shift()) {
      const coordinator = made.get(from) as PackageAgent
      for (const link of pkg.team.filter((candidate) => candidate.from === from)) {
        let agent = made.get(link.to)
        if (!agent) {
          const member = memberOf(link.to)
          const next = await createPackageAgent(prisma, deps, actor, {
            member,
            names: packageNameCandidates(member.name, lead.name),
            subAgentTemplate: packageMemberMarker(pkg.key, member.id),
            teamId: input.lead.teamId,
            visibility: input.lead.visibility,
          })
          if (!next) throw new AgentPackageNameTakenError(member.name)
          agent = next
          created.push(agent)
          made.set(link.to, agent)
          queue.push(link.to)
        }
        // Brand-new agents have no other relationships, so this cannot refuse for a cycle.
        await upsertAgentSpecialist(prisma, actor, coordinator.id, agent.id, { enabled: true, purpose: link.purpose })
      }
    }

    for (const agent of created) {
      await ensureCanonicalAgentCore(prisma, deps.knowledge, files, {
        agentId: agent.id,
        attribution,
        authorId: actor.actor.actorId,
        authorType: 'user',
        organizationId,
        provisionOnly: true,
        uploaderId: actor.actor.actorId,
      })
    }
    await input.afterTeam?.(lead)
    await prisma.$transaction(async (tx) => {
      for (const agent of created) {
        await auditAgentStoreMutation(tx, actor, 'agent.created', agent.id, {
          ownerUserId: actor.actor.actorId, ...input.audit,
          ...(agent.id === lead.id ? {} : { leadAgentId: lead.id }),
        })
      }
    })
    return { lead, members: created.slice(1) }
  } catch (error) {
    const failures: unknown[] = []
    // Last made first: a sub-agent goes before the agent that hands it work.
    for (const [index, agent] of [...created].reverse().entries()) {
      try {
        await removeUnfinishedAgentInstall(prisma, deps.files, {
          agentId: agent.id, attachmentIds: index === 0 ? [...staged] : [], attribution,
          homeChannelId: agent.homeChannelId, organizationId, teamId: input.lead.teamId,
        })
      } catch (cleanupError) {
        failures.push(cleanupError)
      }
    }
    if (failures.length > 0) {
      throw new AggregateError([error, ...failures],
        'The team could not be made, and removing what was made also failed')
    }
    throw error
  }
}

/**
 * A drawn portrait for each agent that has none. A picture is never worth
 * failing for, so every failure is reported and swallowed, and a picture
 * somebody set meanwhile wins over this automatic one.
 */
export const drawPackagePortraits = async (
  prisma: PrismaClient,
  deps: AgentPackageInstallDeps,
  actor: AuthorizedActionContext,
  agents: readonly PackageAgent[],
  teamId: string | null,
): Promise<void> => {
  const generation = deps.avatarGeneration
  if (!generation || agents.length === 0) return
  const place = { organizationId: actor.tenant.organizationId, teamId }
  await Promise.all(agents.map(async (agent) => {
    try {
      const generated = await generateAvatarForNewAgent({
        ...generation,
        actorContext: actor,
        agent: { name: agent.name, role: agent.member.role, systemPrompt: agent.member.instructions },
        fileService: deps.files,
        style: await resolveAgentAvatarStyleSafely(prisma, place),
      })
      if (!generated) return
      await prisma.agent.updateMany({
        data: generatedAvatarFields(generated),
        where: { avatarAttachmentId: null, deletedAt: null, id: agent.id, organizationId: place.organizationId },
      })
    } catch (error) {
      generation.onFailure?.(error)
    }
  }))
}
