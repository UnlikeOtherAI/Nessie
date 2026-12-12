import type { Agent, PrismaClient } from '@prisma/client'
import {
  AddCustomSubAgentBodySchema,
  AddSubAgentTemplateBodySchema,
  type AddCustomSubAgentBody,
  type AddSubAgentTemplateBody,
  type AgentSpecialistGraph,
  type AuthorizedActionContext,
  type SubAgentTemplateAdded,
  type SubAgentTemplates,
} from '@nessie/schemas'
import { AGENT_PACKAGE_FORMAT, agentPackageLead, type AgentPackage } from '@nessie/schemas/agent-packages'

import { AgentSpecialistError, requireSpecialistAgent, resolveSpecialistViewer } from '../agent-specialist-access.js'
import { loadAgentSpecialistGraph } from '../agent-specialist-graph.js'
import { upsertAgentSpecialist } from '../agent-specialists.js'
import { mayCreateAgentsInSelectedTeam } from '../agent-store/authority.js'
import { findBuiltInAgentPackage } from '../agent-templates/built-in.js'
import { listLiveAgentPackages, resolveLiveAgentPackage } from '../agent-templates/catalogue.js'
import { givePackagePortraits } from '../agent-templates/install-content.js'
import {
  AgentPackageNameTakenError,
  installAgentPackage,
  packageNameCandidates,
  type AgentPackageInstallDeps,
} from '../agent-templates/install.js'

/*
 * Adding a ready-made sub-agent to an agent
 * (docs/standards/specialist-teams.md → "Ready-made sub-agents"). One function
 * behind the Sub-agents tab's button, the Agent Designer's tool and the
 * agent's own tool. It takes what the two acts it combines take: creating an
 * agent in the selected team, and connecting it to an agent the person may
 * edit. What it makes is an ordinary agent and an ordinary relationship. What
 * is offered is the published template of that key
 * (docs/standards/agent-templates.md), and a template that has a team of its
 * own brings the whole team or nothing.
 */

export type SubAgentTemplateDeps = AgentPackageInstallDeps

type Viewer = Awaited<ReturnType<typeof resolveSpecialistViewer>>

/** The ready-made sub-agent a key names, as teams are offered it now. */
const templateOf = async (prisma: PrismaClient, key: string): Promise<AgentPackage> => {
  const live = await resolveLiveAgentPackage(prisma, key)
  if (live?.package.placement !== 'sub_agent') {
    // Named for a caller that guessed: an agent or a program reads this and tries a real one.
    const keys = (await listLiveAgentPackages(prisma, { placement: 'sub_agent' })).map((entry) => entry.package.key)
    throw new AgentSpecialistError('SUB_AGENT_TEMPLATE_NOT_FOUND',
      `There is no such ready-made sub-agent. On offer: ${keys.join(', ') || 'none'}.`, 404)
  }
  return live.package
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

/**
 * Whether the app's own translated name and description still describe a
 * template: it is the definition that ships, or a published version that kept
 * both texts.
 */
const describedByApp = (pkg: AgentPackage): boolean => {
  const builtIn = findBuiltInAgentPackage(pkg.key)
  return builtIn !== null && builtIn.summary === pkg.summary
    && agentPackageLead(builtIn).name === agentPackageLead(pkg).name
}

/** `GET /api/v1/agents/:agentId/specialists/templates`. */
export const listSubAgentTemplates = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  coordinatorAgentId: string,
): Promise<SubAgentTemplates> => {
  const viewer = await resolveSpecialistViewer(prisma, actor)
  const coordinator = await requireSpecialistAgent(prisma, viewer, coordinatorAgentId)
  const canAdd = mayCreateAgentsInSelectedTeam(actor) && await viewer.canEdit(coordinator)
  const offered = await listLiveAgentPackages(prisma, { placement: 'sub_agent' })
  const templates = await Promise.all(offered.map(async ({ package: pkg }) => ({
    addedAgentId: (await findAddedSubAgent(prisma, viewer, coordinatorAgentId, pkg.key))?.agent.id ?? null,
    agentCount: pkg.agents.length,
    appCopy: describedByApp(pkg),
    key: pkg.key,
    name: agentPackageLead(pkg).name,
    summary: pkg.summary,
  })))
  return { canAdd, templates }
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

const nameTaken = (name: string) => new AgentSpecialistError('SUB_AGENT_NAME_TAKEN',
  `This team already has an agent named ${name}. Choose another name.`, 409)

/**
 * Makes a package's team as visible as the coordinator and connects its lead
 * to the coordinator. Everything is kept or nothing is: a lead that cannot be
 * connected leaves no agent behind.
 */
const makeAndConnect = async (
  prisma: PrismaClient,
  deps: SubAgentTemplateDeps,
  actor: AuthorizedActionContext,
  coordinator: Agent,
  input: { names: readonly string[]; pkg: AgentPackage; purpose: string; templateKey?: string },
): Promise<SubAgentTemplateAdded> => {
  // A holder, because an assignment made inside the callback is invisible to the type checker here.
  const connected: { graph?: AgentSpecialistGraph } = {}
  const installed = await installAgentPackage(prisma, deps, actor, {
    afterTeam: async (lead) => {
      connected.graph = await upsertAgentSpecialist(prisma, actor, coordinator.id, lead.id,
        { enabled: true, purpose: input.purpose })
    },
    audit: {
      coordinatorAgentId: coordinator.id,
      ...(input.templateKey ? { subAgentTemplate: input.templateKey } : {}),
    },
    lead: {
      names: input.names,
      ...(input.templateKey ? { subAgentTemplate: input.templateKey } : {}),
      teamId: coordinator.teamId,
      // Whoever can reach the coordinator can reach what it hands work to.
      visibility: coordinator.visibility,
    },
    pkg: input.pkg,
  }).catch((error: unknown) => {
    throw error instanceof AgentPackageNameTakenError ? nameTaken(error.agentName) : error
  })
  if (!installed || !connected.graph) throw nameTaken(input.names[0] ?? agentPackageLead(input.pkg).name)
  await givePackagePortraits(prisma, deps, actor, {
    agents: [installed.lead, ...installed.members], key: input.pkg.key, leadId: installed.lead.id,
    teamId: coordinator.teamId,
  })
  return { agentId: installed.lead.id, created: true, graph: connected.graph, name: installed.lead.name }
}

/** `POST /api/v1/agents/:agentId/specialists/templates/:key`. */
export const addSubAgentTemplate = async (
  prisma: PrismaClient,
  deps: SubAgentTemplateDeps,
  actor: AuthorizedActionContext,
  coordinatorAgentId: string,
  key: string,
  input: AddSubAgentTemplateBody = {},
): Promise<SubAgentTemplateAdded> => {
  const body = AddSubAgentTemplateBodySchema.parse(input)
  const pkg = await templateOf(prisma, key)
  const { coordinator, viewer } = await requireEditableCoordinator(prisma, actor, coordinatorAgentId)

  // Once per coordinator: a second press, or a tool call sent twice, finds the first.
  const added = await findAddedSubAgent(prisma, viewer, coordinatorAgentId, pkg.key)
  if (added) {
    const graph = added.enabled && !body.purpose
      ? await loadAgentSpecialistGraph(prisma, actor, coordinatorAgentId)
      : await upsertAgentSpecialist(prisma, actor, coordinatorAgentId, added.agent.id,
        { enabled: true, purpose: body.purpose ?? added.purpose })
    return { agentId: added.agent.id, created: false, graph, name: added.agent.name }
  }
  return makeAndConnect(prisma, deps, actor, coordinator, {
    names: packageNameCandidates(agentPackageLead(pkg).name, coordinator.name),
    pkg,
    purpose: body.purpose ?? pkg.purpose ?? pkg.summary,
    templateKey: pkg.key,
  })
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
  // One agent, described on the spot, in the shape every package has.
  const pkg: AgentPackage = {
    agents: [{
      id: 'sub-agent', instructions: body.instructions, level: 'lowest', name: body.name, personality: '',
      role: body.role,
    }],
    format: AGENT_PACKAGE_FORMAT,
    interface: 'work',
    key: 'sub-agent',
    lead: 'sub-agent',
    minimumAge: null,
    offeredTo: 'everyone',
    placement: 'sub_agent',
    purpose: body.purpose,
    summary: body.role,
    team: [],
  }
  return makeAndConnect(prisma, deps, actor, coordinator, { names: [body.name], pkg, purpose: body.purpose })
}
