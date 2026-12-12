import { channelInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import {
  getAgentSkillPolicy, listPlatformSkills, saveAgentSkillPolicy,
} from '@nessie/knowledge'
import { isAgentAccessibleToActor } from '@nessie/runtime'
import {
  AgentSkillModeSchema, AgentSkillPolicyWriteSchema, AgentSkillSelectionSchema, isAdminActor,
  PlatformSkillCatalogueQuerySchema, UnavailableAgentSkillSelectionSchema, type AuthorizedActionContext,
} from '@nessie/schemas'
import { findEntitledAgent } from '@nessie/team-admin'
import { z } from 'zod'

import { bindAgentToChannelAsPerson, unbindAgentFromChannelAsPerson } from '../../services/agent-channel-bindings.js'
import { readAgentMemorySettings, writeAgentMemorySettings } from '../../services/agent-memories.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { agentId, entitlementScope, NOT_FOUND, withAgents } from './agents.js'

/*
 * An agent's skills (its Skills tab), whether it keeps memories (Advanced →
 * Memories) and the team conversations it is in, as tools
 * (docs/standards/paired-agents.md → "Agents"). Each calls the function the
 * page's own route calls, under that route's authority.
 */

const channelId = z.string().uuid().describe('A conversation id from nessie_agent_channels_list.')
const CHANNEL_LIMIT = 200
const channelSummary = (room: { id: string; label: string }) => ({ channelId: room.id, name: room.label })

const MEMORY_UNAVAILABLE = {
  code: 'MEMORY_UNAVAILABLE', error: 'Memories are not available on this deployment.',
} as const

/** The memory service, once the agent passes the visibility the Memories routes check before anything else. */
const withMemoryAgent = async (context: McpToolContext, actor: AuthorizedActionContext, id: string) => {
  const memories = context.agents?.memories ?? null
  if (!memories) return MEMORY_UNAVAILABLE
  return await isAgentAccessibleToActor(context.prisma, actor, id) ? { memories } : NOT_FOUND
}

/** The agent's team conversations, and for an organisation owner or admin the rooms it could join. */
const channelsOf = async (context: McpToolContext, actor: AuthorizedActionContext, id: string) => {
  const agent = await findEntitledAgent(context.prisma, id, entitlementScope(actor))
  if (!agent) return NOT_FOUND
  const teamId = selectedTeamIdOf(actor.tenant)
  const admin = isAdminActor(actor)
  const rooms = await context.prisma.channel.findMany({
    where: {
      organizationId: actor.tenant.organizationId, deletedAt: null, AND: [channelInTeamWhere(teamId)],
      ...(admin
        // A room an admin may place agents in: never a direct message or a system conversation.
        ? { OR: [{ id: { in: agent.channelIds } },
          { type: 'standard', dmKey: null, systemChannelType: null, dashboardId: null }] }
        : { id: { in: agent.channelIds }, members: { some: { userId: actor.actor.actorId } } }),
    },
    orderBy: { label: 'asc' }, select: { id: true, label: true }, take: CHANNEL_LIMIT + 1,
  })
  const current = new Set<string>(agent.channelIds)
  return {
    agentId: agent.id,
    canChange: admin,
    channels: rooms.filter((room) => current.has(room.id)).map(channelSummary),
    ...(admin ? { available: rooms.slice(0, CHANNEL_LIMIT).filter((room) => !current.has(room.id))
      .map(channelSummary) } : {}),
    truncated: rooms.length > CHANNEL_LIMIT,
  }
}

export const agentSettingsTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_agent_skills_get', title: 'Read an agent\'s skills', effect: 'read',
    description: 'Read the skills an agent may load, as its Skills tab shows them: the mode (all_published or '
      + 'selected_only), each chosen skill\'s load mode, what is in effect, the revision to save against, and up '
      + 'to 20 published skills that match `query` with their ids.',
    inputSchema: { agentId, query: z.string().trim().min(1).max(200).optional() },
    run: (context, input) => withAgents(context, 'agents_read', async (_runtime, actor) => {
      const id = agentId.parse(input.agentId)
      const policy = await getAgentSkillPolicy(context.prisma, actor, id)
      // Reading the policy authorized the catalogue too, as the catalogue route asks first.
      const catalogue = await listPlatformSkills(context.prisma, PlatformSkillCatalogueQuerySchema.parse({
        limit: 20, ...(typeof input.query === 'string' ? { query: input.query } : {}),
      }), true)
      return { agentId: id, policy, catalogue: catalogue.data }
    }),
  },
  {
    name: 'nessie_agent_skills_set', title: 'Set an agent\'s skills', effect: 'write',
    description: 'Save which skills an agent may load, as its Skills tab does. Send the whole choice with the '
      + 'revision from nessie_agent_skills_get: a newer save is refused. Each selection is a skill id with a load '
      + 'mode: available (loaded when needed), always (loaded on every run) or excluded.',
    inputSchema: {
      agentId,
      mode: AgentSkillModeSchema,
      revision: z.number().int().min(0),
      selections: z.array(AgentSkillSelectionSchema).max(200),
      unavailableSelections: z.array(UnavailableAgentSkillSelectionSchema).max(200).optional(),
    },
    run: (context, input) => withAgents(context, 'agents_write', async (_runtime, actor) => {
      const { agentId: raw, ...policy } = input
      const id = agentId.parse(raw)
      const parsed = AgentSkillPolicyWriteSchema.safeParse(policy)
      if (!parsed.success) return { code: 'VALIDATION_ERROR', error: 'Choose each skill once, with a load mode.' }
      return { saved: true, policy: await saveAgentSkillPolicy(context.prisma, actor, id, parsed.data) }
    }),
  },
  {
    name: 'nessie_agent_memory_get', title: 'Read an agent\'s memory setting', effect: 'read',
    description: 'Read whether an agent keeps memories of what it learns, whether this account may change that, '
      + 'and whether the memory service is connected.',
    inputSchema: { agentId },
    run: (context, input) => withAgents(context, 'agents_read', async (_runtime, actor) => {
      const id = agentId.parse(input.agentId)
      const admitted = await withMemoryAgent(context, actor, id)
      if (!('memories' in admitted)) return admitted
      const { memories } = admitted
      return { agentId: id, ...await readAgentMemorySettings(memories, actor, id) }
    }),
  },
  {
    name: 'nessie_agent_memory_set', title: 'Turn an agent\'s memory on or off', effect: 'write',
    description: 'Turn an agent\'s memories on or off, as Advanced → Memories does. Whoever may edit the agent '
      + 'can change it.',
    inputSchema: { agentId, enabled: z.boolean() },
    run: (context, input) => withAgents(context, 'agents_write', async (_runtime, actor) => {
      const id = agentId.parse(input.agentId)
      const admitted = await withMemoryAgent(context, actor, id)
      if (!('memories' in admitted)) return admitted
      const { memories } = admitted
      return { agentId: id, saved: true,
        ...await writeAgentMemorySettings(memories, actor, id, z.boolean().parse(input.enabled)) }
    }),
  },
  {
    name: 'nessie_agent_channels_list', title: 'List an agent\'s conversations', effect: 'read',
    description: 'List the team conversations an agent is in. For an organisation owner or admin, also the '
      + 'rooms in this team it could be added to, under available.',
    inputSchema: { agentId },
    run: (context, input) => withAgents(context, 'agents_read', (_runtime, actor) =>
      channelsOf(context, actor, agentId.parse(input.agentId))),
  },
  {
    name: 'nessie_agent_channel_add', title: 'Add an agent to a conversation', effect: 'write',
    description: 'Add an agent to a team room, as an organisation owner or admin does from the room\'s members. '
      + 'Direct messages and system conversations are refused. It does not make this person a member of the room.',
    inputSchema: { agentId, channelId },
    run: (context, input) => withAgents(context, 'agents_write', async (_runtime, actor) => {
      const id = agentId.parse(input.agentId)
      await bindAgentToChannelAsPerson(context.prisma, actor, id, channelId.parse(input.channelId))
      return { added: true, ...await channelsOf(context, actor, id) }
    }),
  },
  {
    name: 'nessie_agent_channel_remove', title: 'Remove an agent from a conversation', effect: 'delete',
    description: 'Take an agent out of a team room, with the same standing as adding it. '
      + 'The agent itself is unchanged.',
    inputSchema: { agentId, channelId },
    run: (context, input) => withAgents(context, 'agents_write', async (_runtime, actor) => {
      const id = agentId.parse(input.agentId)
      await unbindAgentFromChannelAsPerson(context.prisma, actor, id, channelId.parse(input.channelId))
      return { removed: true, ...await channelsOf(context, actor, id) }
    }),
  },
]
