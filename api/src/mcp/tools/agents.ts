import { selectedTeamIdOf } from '@nessie/db'
import { coreDocumentFilename } from '@nessie/knowledge'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import {
  AgentContextStrategySchema, AgentEffortSchema, AgentModelTierSchema, AgentVisibilitySchema, RunCreditLimitSchema,
  StoredAgentThinkingSchema, SubAgentTemplateKeySchema, VoiceNameSchema, isAdminActor,
  type AgentRecord, type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  addSubAgentTemplate, findEntitledAgent, isOrganisationModelLane, listAgentsForUser, listSubAgentTemplates,
  loadAgentSpecialistGraph, removeAgentSpecialist, upsertAgentSpecialist,
} from '@nessie/team-admin'
import { z } from 'zod'

import { AGENTS_UNAVAILABLE, agentsCall, type McpAgentsRuntime } from '../agents-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

/*
 * Agents and their sub-agents, as tools (docs/standards/paired-agents.md →
 * "Agents"). Each calls the function the person's own screen calls: the agent
 * list and form, and the Sub-agents tab. So a program creates the agent the
 * form would, owned by the person it is signed in as, and gives an agent a
 * sub-agent only where that person may edit it.
 */

export const agentId = z.string().uuid().describe('An agent id from nessie_agent_list.')
const subAgentId = z.string().uuid().describe('The id of the agent that receives the work.')
const name = z.string().trim().min(1).max(120).describe('The agent\'s name, unique in its team.')
const role = z.string().trim().min(1).max(200).describe('Its job in a few words, shown beside its name.')
const instructions = z.string().max(100_000)
  .describe('What the agent is for and how it works, as plain instructions to a colleague.')
const personality = z.string().max(10_000).describe('How it talks to people. An empty string removes it.')
const level = AgentModelTierSchema.describe('The model level on the organisation\'s models: low is the cheapest. '
  + 'A level the team does not offer, or that this person may not choose, is refused.')
const thinking = StoredAgentThinkingSchema.describe('Thinking on the level: quick, deep, or null for Standard.')
const purpose = z.string().trim().min(1).max(1000)
  .describe('When the agent should hand it work and what it should send back.')
const effort = AgentEffortSchema.describe('How hard a person\'s own model thinks per turn. It does not limit what a '
  + 'task may spend. An agent on a level uses thinking instead.')
const contextStrategy = AgentContextStrategySchema.describe('Working context. agent_managed lets the agent decide '
  + 'what to retain, shorten or retrieve as it works; standard keeps the conversation as it is.')
const voice = VoiceNameSchema.nullable().describe('The voice it speaks in on a call; null for the default voice.')
const todosEnabled = z.boolean().describe('Whether it keeps to-do checklists. Only an organisation owner or admin '
  + 'can change this; everyone who can see the agent can read the steps.')
const defaultRunCreditCap = RunCreditLimitSchema.nullable().describe('Credits each run is asked to stay within '
  + 'by default, as a decimal string such as "2.5"; null for none. Advice to the run: it never stops paid work.')

export const entitlementScope = (actor: AuthorizedActionContext) => ({
  includeUnbound: isAdminActor(actor),
  organizationId: actor.tenant.organizationId,
  sourceActor: actor,
  teamId: selectedTeamIdOf(actor.tenant),
  userId: actor.actor.actorId,
})

type AgentFields = Pick<AgentRecord, 'id' | 'name' | 'role' | 'status' | 'visibility' | 'ownerUserId' | 'provider'
  | 'model' | 'modelTier' | 'thinking' | 'modelSubscriptionId' | 'localInferenceBindingId'>

/** One agent as a program reads it: what it is, what it runs on and whether it is this person's. */
const summary = (actor: AuthorizedActionContext, agent: AgentFields) => ({
  id: agent.id,
  name: agent.name,
  role: agent.role,
  status: agent.status,
  visibility: agent.visibility,
  yours: agent.ownerUserId === actor.actor.actorId,
  // An agent on the organisation's models has a level; a person's own model keeps its name.
  ...(isOrganisationModelLane({
    localInferenceBindingId: agent.localInferenceBindingId, modelSubscriptionId: agent.modelSubscriptionId,
    provider: agent.provider,
  })
    ? { level: agent.modelTier ?? 'medium', thinking: agent.thinking ?? null }
    : { ownModel: `${agent.provider ?? ''}/${agent.model ?? ''}` }),
  page: `/admin/agents/${agent.id}`,
})

/**
 * The person this call runs as, carrying this request's own proof of their
 * place in the team. A session request is given one by request admission; an
 * MCP call is not, and the agent services check it before every change, so it
 * is prepared here from the same admission the session path uses.
 */
export const admitMcpAgentActor = async (
  context: McpToolContext,
): Promise<{ actor: AuthorizedActionContext } | { code: string; error: string }> => {
  if (!context.humanAuthority) return { actor: context.actorContext }
  const prepared = await prepareActorHumanAuthority(context.humanAuthority, context.actorContext)
  if (prepared.decision.status === 'unavailable') {
    return { code: 'AUTHORIZATION_UNAVAILABLE', error: 'Your team access could not be verified. Please retry.' }
  }
  return prepared.actorContext
    ? { actor: prepared.actorContext }
    : { code: 'NOT_A_MEMBER', error: 'Your access to this team is not active.' }
}

export const withAgents = async <T>(context: McpToolContext, required: 'agents_read' | 'agents_write',
  work: (runtime: McpAgentsRuntime, actor: AuthorizedActionContext) => Promise<T>) => {
  requireScope(context.scopes, required)
  const runtime = context.agents
  if (!runtime) return AGENTS_UNAVAILABLE
  const admitted = await admitMcpAgentActor(context)
  if ('code' in admitted) return admitted
  return agentsCall(() => work(runtime, admitted.actor))
}

export const NOT_FOUND = { code: 'AGENT_NOT_FOUND', error: 'Agent not found' } as const

/** What the agent's About and Access tabs show, beside its summary. */
const settings = (agent: AgentRecord) => ({
  effort: agent.effort ?? null,
  contextStrategy: agent.contextStrategy ?? 'standard',
  voice: agent.voiceName ?? null,
  todosEnabled: agent.todosEnabled,
  defaultRunCreditCap: agent.defaultRunCreditCap ?? null,
  // Fixed by what kind of agent it is; no page changes them.
  delegationMode: agent.delegationMode ?? 'none',
  surfacePolicy: agent.surfacePolicy ?? 'shared',
  browserEnabled: agent.browserEnabled === true,
  channelIds: agent.channelIds,
})

/** The team around one agent: who hands work to whom, and the ready-made sub-agents it can still be given. */
const team = async (context: McpToolContext, actor: AuthorizedActionContext, id: string) => {
  const [graph, templates] = await Promise.all([
    loadAgentSpecialistGraph(context.prisma, actor, id),
    listSubAgentTemplates(context.prisma, actor, id),
  ])
  return {
    agentId: graph.rootAgentId,
    canChange: graph.canEdit,
    agents: graph.nodes.map((node) => ({
      id: node.agentId, name: node.name, role: node.role, status: node.status,
      ...(node.modelTier ? { level: node.modelTier } : { ownModel: `${node.provider ?? ''}/${node.model ?? ''}` }),
    })),
    handsWorkTo: graph.edges.map((edge) => ({
      agentId: edge.coordinatorAgentId, subAgentId: edge.specialistAgentId,
      purpose: edge.purpose, enabled: edge.enabled,
    })),
    readyMade: templates.templates.map((template) => ({
      template: template.key, name: template.name, summary: template.summary,
      // More than one: it comes with sub-agents of its own, added with it or not at all.
      agents: template.agentCount, addedAgentId: template.addedAgentId,
    })),
    truncated: graph.truncated,
  }
}

export const agentTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_agent_list', title: 'List agents', effect: 'read',
    description: 'List the agents this account can see in the team: each one\'s name, job, model level, '
      + 'whether it is private or the team\'s, and whether this account owns it. `query` narrows by name. '
      + 'Built-in agents are not listed.',
    inputSchema: { query: z.string().trim().min(1).max(200).optional() },
    run: (context, input) => withAgents(context, 'agents_read', async (_runtime, actor) => {
      const { includeUnbound, organizationId, teamId, userId } = entitlementScope(actor)
      const agents = await listAgentsForUser(context.prisma, userId, organizationId, teamId, includeUnbound,
        false, actor)
      // A filter over the already-authorized list, never a second query.
      const needle = typeof input.query === 'string' ? input.query.toLowerCase() : null
      return {
        agents: agents
          // A temporary helper is one job's branch, never an agent to manage.
          .filter((agent) => !agent.parentAgentId && (!needle || agent.name.toLowerCase().includes(needle)))
          .map((agent) => summary(actor, agent)),
      }
    }),
  },
  {
    name: 'nessie_agent_get', title: 'Read an agent', effect: 'read',
    description: 'Read one agent: its job, model level, visibility, settings, the conversations it is in, and its '
      + 'instructions and personality where this account may read them. coreDocuments names the AGENTS.md and '
      + 'personality.md pages they live in: read one with nessie_doc_source_read and save a new version with '
      + 'nessie_doc_source_update. nessie_agent_team_get reads who it hands work to.',
    inputSchema: { agentId },
    run: (context, input) => withAgents(context, 'agents_read', async (runtime, actor) => {
      const id = agentId.parse(input.agentId)
      const agent = await findEntitledAgent(context.prisma, id, entitlementScope(actor))
      if (!agent) return NOT_FOUND
      const core = await runtime.core(actor, id)
      return {
        ...summary(actor, agent),
        ...settings(agent),
        ...(core === 'denied'
          ? { instructionsUnavailable: 'This account may not read this agent\'s instructions.' }
          : {
            instructions: core?.systemPrompt ?? '', personality: core?.speakingStyle ?? '',
            coreDocuments: (core?.documents ?? []).map((document) => ({
              role: document.role, filename: coreDocumentFilename(document.role),
              pageId: document.pageId, versionId: document.versionId,
            })),
          }),
      }
    }),
  },
  {
    name: 'nessie_agent_create', title: 'Create an agent', effect: 'write',
    description: 'Create an agent in this team, owned by this account, exactly as the New agent form does. '
      + 'A private agent is this person\'s alone and can never be made the team\'s later; a team agent can be '
      + 'added to channels. It starts with the ordinary tools and no browser, research or app access: those '
      + 'are granted by a person on the agent\'s Access page. To make it another agent\'s sub-agent, follow '
      + 'with nessie_agent_sub_agent_set.',
    inputSchema: {
      name,
      role: role.optional(),
      instructions: instructions.optional(),
      personality: personality.optional(),
      level: level.optional(),
      thinking: thinking.optional(),
      visibility: AgentVisibilitySchema.describe('private: only this person can use it, for good. '
        + 'team: the whole team can, and it can be added to channels.'),
    },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      const agent = await runtime.create(actor, {
        name: name.parse(input.name),
        ...(input.role === undefined ? {} : { role: role.parse(input.role) }),
        ...(input.instructions === undefined ? {} : { systemPrompt: instructions.parse(input.instructions) }),
        ...(input.personality === undefined ? {} : { speakingStyle: personality.parse(input.personality) }),
        ...(input.level === undefined ? {} : { modelTier: level.parse(input.level) }),
        ...(input.thinking === undefined ? {} : { thinking: thinking.parse(input.thinking) }),
        visibility: AgentVisibilitySchema.parse(input.visibility),
      })
      return { created: true, ...summary(actor, agent) }
    }),
  },
  {
    name: 'nessie_agent_update', title: 'Change an agent', effect: 'write',
    description: 'Change an agent this account may edit, as its About tab does: name, job, instructions, '
      + 'personality, model level and thinking, reasoning effort, working context, call voice, to-dos and the '
      + 'default credit cap for a run. Omit a field to keep it. Tools and the browser are changed with '
      + 'nessie_agent_access_set, computers with nessie_agent_computer_access_set.',
    inputSchema: {
      agentId,
      name: name.optional(),
      role: role.optional(),
      instructions: instructions.optional(),
      personality: personality.optional(),
      level: level.optional(),
      thinking: thinking.optional(),
      effort: effort.optional(),
      contextStrategy: contextStrategy.optional(),
      voice: voice.optional(),
      todosEnabled: todosEnabled.optional(),
      defaultRunCreditCap: defaultRunCreditCap.optional(),
    },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      const id = agentId.parse(input.agentId)
      const agent = await runtime.update(actor, id, {
        ...(input.name === undefined ? {} : { name: name.parse(input.name) }),
        ...(input.role === undefined ? {} : { role: role.parse(input.role) }),
        ...(input.instructions === undefined ? {} : { systemPrompt: instructions.parse(input.instructions) }),
        ...(input.personality === undefined ? {} : { speakingStyle: personality.parse(input.personality) }),
        ...(input.level === undefined ? {} : { modelTier: level.parse(input.level) }),
        ...(input.thinking === undefined ? {} : { thinking: thinking.parse(input.thinking) }),
        ...(input.effort === undefined ? {} : { effort: effort.parse(input.effort) }),
        ...(input.contextStrategy === undefined ? {}
          : { contextStrategy: contextStrategy.parse(input.contextStrategy) }),
        ...(input.voice === undefined ? {} : { voiceName: voice.parse(input.voice) }),
        ...(input.todosEnabled === undefined ? {} : { todosEnabled: todosEnabled.parse(input.todosEnabled) }),
        ...(input.defaultRunCreditCap === undefined ? {}
          : { defaultRunCreditCap: defaultRunCreditCap.parse(input.defaultRunCreditCap) }),
      })
      return agent ? { updated: true, ...summary(actor, agent), ...settings(agent) } : NOT_FOUND
    }),
  },
  {
    name: 'nessie_agent_team_get', title: 'Read an agent\'s sub-agents', effect: 'read',
    description: 'Read the team around one agent: the sub-agents it hands work to, the agents that hand work '
      + 'to it, each relationship\'s purpose, and the ready-made sub-agents it can still be given. Only agents '
      + 'this account can see are named.',
    inputSchema: { agentId },
    run: (context, input) => withAgents(context, 'agents_read', (_runtime, actor) =>
      team(context, actor, agentId.parse(input.agentId))),
  },
  {
    name: 'nessie_agent_sub_agent_hire', title: 'Add a ready-made sub-agent', effect: 'write',
    description: 'Give an agent a ready-made sub-agent in one step: the sub-agent is created and connected. '
      + 'researcher looks things up on the public web and reports back with sources, on the lowest-cost model '
      + 'level this account may choose. nessie_agent_team_get lists every one on offer under readyMade; one '
      + 'that brings sub-agents of its own adds them all or nothing. An agent keeps one of each: adding it '
      + 'again returns the one it has. This account must be able to edit the agent.',
    inputSchema: { agentId, template: SubAgentTemplateKeySchema, purpose: purpose.optional() },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      const id = agentId.parse(input.agentId)
      const added = await addSubAgentTemplate(context.prisma, runtime.subAgentDeps(actor),
        actor, id, SubAgentTemplateKeySchema.parse(input.template),
        input.purpose === undefined ? {} : { purpose: purpose.parse(input.purpose) })
      return {
        created: added.created, subAgentId: added.agentId, name: added.name, team: await team(context, actor, id),
      }
    }),
  },
  {
    name: 'nessie_agent_sub_agent_set', title: 'Set a sub-agent', effect: 'write',
    description: 'Make an existing agent a sub-agent of another, or change what it does for it. This account '
      + 'must be able to edit both agents. The sub-agent keeps its own instructions, model and tools, and '
      + 'gains no access. Set enabled to false to stop work being handed to it without removing it.',
    inputSchema: { agentId, subAgentId, purpose, enabled: z.boolean().optional() },
    run: (context, input) => withAgents(context, 'agents_write', async (_runtime, actor) => {
      const id = agentId.parse(input.agentId)
      await upsertAgentSpecialist(context.prisma, actor, id, subAgentId.parse(input.subAgentId), {
        enabled: input.enabled === undefined ? true : z.boolean().parse(input.enabled),
        purpose: purpose.parse(input.purpose),
      })
      return { saved: true, team: await team(context, actor, id) }
    }),
  },
  {
    name: 'nessie_agent_sub_agent_remove', title: 'Remove a sub-agent', effect: 'delete',
    description: 'Stop an agent handing work to a sub-agent. Work already queued for it stops. Both agents '
      + 'stay as they are; nothing is deleted.',
    inputSchema: { agentId, subAgentId },
    run: (context, input) => withAgents(context, 'agents_write', async (_runtime, actor) => {
      const id = agentId.parse(input.agentId)
      await removeAgentSpecialist(context.prisma, actor, id, subAgentId.parse(input.subAgentId))
      return { removed: true, team: await team(context, actor, id) }
    }),
  },
]
