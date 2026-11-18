import type { Agent, PrismaClient } from '@prisma/client'
import { ensureCanonicalAgentCore, type KnowledgeProvider } from '@nessie/knowledge'
import { attributionFromActorContext, type FileService } from '@nessie/runtime'
import {
  AddCustomSubAgentBodySchema,
  AddSubAgentTemplateBodySchema,
  modelTierRank,
  type AddCustomSubAgentBody,
  type AddSubAgentTemplateBody,
  type AgentModelTier,
  type AuthorizedActionContext,
  type ModelLevelAccess,
  type SubAgentTemplateAdded,
  type SubAgentTemplates,
} from '@nessie/schemas'

import { generateAvatarForNewAgent, generatedAvatarFields } from '../agent-avatar-generation.js'
import { resolveAgentAvatarStyleSafely } from '../agent-avatar-style.js'
import { AGENT_MANAGEMENT_ERROR_CODES, AgentManagementError, createAgentRecord } from '../agent-create.js'
import { listAdmittedModelTiers, type AgentModelTierSources } from '../agent-model-tier-admission.js'
import { AgentSpecialistError, requireSpecialistAgent, resolveSpecialistViewer } from '../agent-specialist-access.js'
import { loadAgentSpecialistGraph } from '../agent-specialist-graph.js'
import { upsertAgentSpecialist } from '../agent-specialists.js'
import { auditAgentStoreMutation } from '../agent-store/audit.js'
import { mayCreateAgentsInSelectedTeam } from '../agent-store/authority.js'
import { toolPolicyKeepingCategories } from '../category-tool-policy.js'
import { isModelLevelAdmin } from '../model-level-access.js'
import { findSubAgentTemplate, SUB_AGENT_TEMPLATES, type SubAgentTemplate } from './registry.js'

/*
 * Adding a ready-made sub-agent to an agent
 * (docs/standards/specialist-teams.md → "Ready-made sub-agents"). One function
 * behind the Sub-agents tab's button, the Agent Designer's tool and the
 * agent's own tool. It takes what the two acts it combines take: creating an
 * agent in the selected team, and connecting it to an agent the person may
 * edit. What it makes is an ordinary agent and an ordinary relationship.
 */

export type SubAgentTemplateDeps = {
  files: FileService
  knowledge: KnowledgeProvider
  /** Where the levels this team's agents are offered are read from. */
  models: AgentModelTierSources
  avatarGeneration?: Omit<Parameters<typeof generateAvatarForNewAgent>[0],
    'actorContext' | 'agent' | 'fileService' | 'style'>
}

type Viewer = Awaited<ReturnType<typeof resolveSpecialistViewer>>

const templateOf = (key: string): SubAgentTemplate => {
  const template = findSubAgentTemplate(key)
  if (!template) throw new AgentSpecialistError('SUB_AGENT_TEMPLATE_NOT_FOUND', 'There is no such ready-made sub-agent.', 404)
  return template
}

/** The sub-agent this coordinator already has from a template, when the viewer can reach it. */
const findAddedSubAgent = async (
  prisma: PrismaClient,
  viewer: Viewer,
  coordinatorAgentId: string,
  key: string,
): Promise<{ agent: Agent; enabled: boolean; purpose: string } | null> => {
  const relationship = await prisma.agentSpecialist.findFirst({
    include: { specialist: true },
    orderBy: { createdAt: 'asc' },
    where: {
      coordinatorAgentId,
      organizationId: viewer.actor.organizationId,
      specialist: { AND: [viewer.where], subAgentTemplate: key },
    },
  })
  return relationship
    ? { agent: relationship.specialist, enabled: relationship.enabled, purpose: relationship.purpose }
    : null
}

/** `GET /api/agents/:agentId/specialists/templates`. */
export const listSubAgentTemplates = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  coordinatorAgentId: string,
): Promise<SubAgentTemplates> => {
  const viewer = await resolveSpecialistViewer(prisma, actor)
  const coordinator = await requireSpecialistAgent(prisma, viewer, coordinatorAgentId)
  const canAdd = mayCreateAgentsInSelectedTeam(actor) && await viewer.canEdit(coordinator)
  const templates = await Promise.all(SUB_AGENT_TEMPLATES.map(async (template) => ({
    addedAgentId: (await findAddedSubAgent(prisma, viewer, coordinatorAgentId, template.key))?.agent.id ?? null,
    key: template.key,
  })))
  return { canAdd, templates }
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

const lowestTierFor = async (
  prisma: PrismaClient,
  deps: SubAgentTemplateDeps,
  actor: AuthorizedActionContext,
  teamId: string | null,
): Promise<AgentModelTier | undefined> => {
  const organizationId = actor.tenant.organizationId
  const offers = await listAdmittedModelTiers(prisma, { ...deps.models, organizationId, teamId })
  return lowestChoosableTier(offers.tiers, () => isModelLevelAdmin(prisma, {
    organizationId, sourceActor: actor, teamId, userId: actor.actor.actorId,
  }))
}

/** What a new sub-agent is made from: a template, or what an agent was asked to make for itself. */
type NewSubAgent = {
  instructions: string
  /** The names to try, in order: a team's agent names are unique. */
  names: readonly string[]
  personality?: string
  role: string
  templateKey?: string
  /** Absent: the ordinary tools every new agent starts with. */
  toolPolicy?: Record<string, boolean>
}

/** The plain name, then the coordinator's beside it. */
const nameCandidates = (name: string, coordinatorName: string): string[] => {
  const beside = `${name} (${coordinatorName.trim().slice(0, 60)})`
  return [name, beside, ...[2, 3, 4, 5].map((number) => `${beside} ${number}`)]
}

const createSubAgent = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  definition: NewSubAgent,
  coordinator: Agent,
  modelTier: AgentModelTier | undefined,
) => {
  for (const name of definition.names) {
    try {
      return await createAgentRecord(prisma, {
        sourceActor: actor,
        agentKind: 'shared',
        ...(modelTier ? { modelTier } : {}),
        name,
        organizationId: actor.tenant.organizationId,
        ownerUserId: actor.actor.actorId,
        ...(actor.tenant.projectId ? { projectId: actor.tenant.projectId } : {}),
        role: definition.role,
        // The two columns seed AGENTS.md and personality.md, as a form-made agent's do.
        ...(definition.personality ? { speakingStyle: definition.personality } : {}),
        ...(definition.templateKey ? { subAgentTemplate: definition.templateKey } : {}),
        systemPrompt: definition.instructions,
        ...(coordinator.teamId ? { teamId: coordinator.teamId } : {}),
        ...(definition.toolPolicy ? { toolPolicy: definition.toolPolicy } : {}),
        // Whoever can reach the coordinator can reach what it hands work to.
        visibility: coordinator.visibility,
      })
    } catch (error) {
      const taken = error instanceof AgentManagementError
        && error.code === AGENT_MANAGEMENT_ERROR_CODES.NAME_CONFLICT
      if (!taken) throw error
    }
  }
  throw new AgentSpecialistError('SUB_AGENT_NAME_TAKEN',
    `This team already has an agent named ${definition.names[0]}. Choose another name.`, 409)
}

/**
 * A picture is never worth failing for, so every failure is reported and
 * swallowed; a picture somebody set meanwhile wins over this automatic one.
 */
const giveSubAgentPortrait = async (
  prisma: PrismaClient,
  deps: SubAgentTemplateDeps,
  actor: AuthorizedActionContext,
  agent: { id: string; instructions: string; name: string; role: string; teamId: string | null },
): Promise<void> => {
  if (!deps.avatarGeneration) return
  try {
    const place = { organizationId: actor.tenant.organizationId, teamId: agent.teamId }
    const generated = await generateAvatarForNewAgent({
      ...deps.avatarGeneration,
      actorContext: actor,
      agent: { name: agent.name, role: agent.role, systemPrompt: agent.instructions },
      fileService: deps.files,
      style: await resolveAgentAvatarStyleSafely(prisma, place),
    })
    if (!generated) return
    await prisma.agent.updateMany({
      data: generatedAvatarFields(generated),
      where: { avatarAttachmentId: null, deletedAt: null, id: agent.id, organizationId: place.organizationId },
    })
  } catch (error) {
    deps.avatarGeneration.onFailure?.(error)
  }
}

/** The coordinator, when this person may give it a sub-agent. */
const requireEditableCoordinator = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  coordinatorAgentId: string,
) => {
  const viewer = await resolveSpecialistViewer(prisma, actor)
  const coordinator = await requireSpecialistAgent(prisma, viewer, coordinatorAgentId)
  if (!mayCreateAgentsInSelectedTeam(actor) || !await viewer.canEdit(coordinator)) {
    throw new AgentSpecialistError('SPECIALIST_EDIT_DENIED',
      'Only somebody who can edit this agent can give it a sub-agent.')
  }
  return { coordinator, viewer }
}

/** Makes the agent on the cheapest level its hirer may choose and connects it. */
const makeAndConnect = async (
  prisma: PrismaClient,
  deps: SubAgentTemplateDeps,
  actor: AuthorizedActionContext,
  coordinator: Agent,
  definition: NewSubAgent,
  purpose: string,
): Promise<SubAgentTemplateAdded> => {
  const modelTier = await lowestTierFor(prisma, deps, actor, coordinator.teamId)
  const agent = await createSubAgent(prisma, actor, definition, coordinator, modelTier)
  // A brand-new agent has no relationships, so this cannot refuse for a cycle.
  const graph = await upsertAgentSpecialist(prisma, actor, coordinator.id, agent.id, { enabled: true, purpose })
  // Idempotent: a complete core is left alone, so a press that failed here
  // finishes the documents the next time the agent is opened or run.
  await ensureCanonicalAgentCore(prisma, deps.knowledge, deps.files, {
    agentId: agent.id,
    attribution: attributionFromActorContext(actor),
    authorId: actor.actor.actorId,
    authorType: 'user',
    organizationId: actor.tenant.organizationId,
    provisionOnly: true,
    uploaderId: actor.actor.actorId,
  })
  await prisma.$transaction((tx) => auditAgentStoreMutation(tx, actor, 'agent.created', agent.id, {
    coordinatorAgentId: coordinator.id, ownerUserId: actor.actor.actorId,
    ...(definition.templateKey ? { subAgentTemplate: definition.templateKey } : {}),
  }))
  await giveSubAgentPortrait(prisma, deps, actor, {
    id: agent.id, instructions: definition.instructions, name: agent.name, role: definition.role,
    teamId: coordinator.teamId,
  })
  return { agentId: agent.id, created: true, graph, name: agent.name }
}

/** `POST /api/agents/:agentId/specialists/templates/:key`. */
export const addSubAgentTemplate = async (
  prisma: PrismaClient,
  deps: SubAgentTemplateDeps,
  actor: AuthorizedActionContext,
  coordinatorAgentId: string,
  key: string,
  input: AddSubAgentTemplateBody = {},
): Promise<SubAgentTemplateAdded> => {
  const body = AddSubAgentTemplateBodySchema.parse(input)
  const template = templateOf(key)
  const { coordinator, viewer } = await requireEditableCoordinator(prisma, actor, coordinatorAgentId)

  // Once per coordinator: a second press, or a tool call sent twice, finds the first.
  const added = await findAddedSubAgent(prisma, viewer, coordinatorAgentId, template.key)
  if (added) {
    const graph = added.enabled && !body.purpose
      ? await loadAgentSpecialistGraph(prisma, actor, coordinatorAgentId)
      : await upsertAgentSpecialist(prisma, actor, coordinatorAgentId, added.agent.id,
        { enabled: true, purpose: body.purpose ?? added.purpose })
    return { agentId: added.agent.id, created: false, graph, name: added.agent.name }
  }
  return makeAndConnect(prisma, deps, actor, coordinator, {
    instructions: template.instructions,
    names: nameCandidates(template.name, coordinator.name),
    personality: template.personality,
    role: template.role,
    templateKey: template.key,
    toolPolicy: toolPolicyKeepingCategories(template.toolCategories),
  }, body.purpose ?? template.purpose)
}

/**
 * A sub-agent made for a job no template covers: what an agent makes for
 * itself when the person it is working for asks. An ordinary agent with the
 * ordinary tools every new agent starts with, on the cheapest level its hirer
 * may choose, connected to the agent that asked. A sub-agent of that name the
 * coordinator already has is returned instead of a second one.
 */
export const addCustomSubAgent = async (
  prisma: PrismaClient,
  deps: SubAgentTemplateDeps,
  actor: AuthorizedActionContext,
  coordinatorAgentId: string,
  input: AddCustomSubAgentBody,
): Promise<SubAgentTemplateAdded> => {
  const body = AddCustomSubAgentBodySchema.parse(input)
  const { coordinator, viewer } = await requireEditableCoordinator(prisma, actor, coordinatorAgentId)
  const existing = await prisma.agentSpecialist.findFirst({
    include: { specialist: true },
    where: {
      coordinatorAgentId,
      organizationId: viewer.actor.organizationId,
      specialist: { AND: [viewer.where], name: { equals: body.name, mode: 'insensitive' } },
    },
  })
  if (existing) {
    const graph = await upsertAgentSpecialist(prisma, actor, coordinatorAgentId, existing.specialistAgentId,
      { enabled: true, purpose: body.purpose })
    return { agentId: existing.specialistAgentId, created: false, graph, name: existing.specialist.name }
  }
  return makeAndConnect(prisma, deps, actor, coordinator, {
    instructions: body.instructions, names: [body.name], role: body.role,
  }, body.purpose)
}
