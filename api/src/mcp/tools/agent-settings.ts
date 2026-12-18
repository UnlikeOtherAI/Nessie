import { channelInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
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
import { readAgentMemorySettings } from '../../services/agent-memories.js'
import { AgentTelephoneVoiceError } from '../../services/voice/telephony/agent-telephone-voice.js'
import { AGENTS_UNAVAILABLE } from '../agents-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { readAgentAccess, readAgentComputers } from './agent-access.js'
import { admitMcpAgentActor, agentId, entitlementScope, NOT_FOUND, withAgents } from './agents.js'

const channelId = z.string().uuid().describe('A conversation id from nessie_agent_config_get (aspect channels).')
const CHANNEL_LIMIT = 200
const channelSummary = (room: { id: string; label: string }) => ({ channelId: room.id, name: room.label })

const MEMORY_UNAVAILABLE = {
  code: 'MEMORY_UNAVAILABLE', error: 'Memories are not available on this deployment.',
} as const

const withMemoryAgent = async (context: McpToolContext, actor: AuthorizedActionContext, id: string) => {
  const memories = context.agents?.memories ?? null
  if (!memories) return MEMORY_UNAVAILABLE
  return await isAgentAccessibleToActor(context.prisma, actor, id) ? { memories } : NOT_FOUND
}

const channelsOf = async (context: McpToolContext, actor: AuthorizedActionContext, id: string) => {
  const agent = await findEntitledAgent(context.prisma, id, entitlementScope(actor))
  if (!agent) return NOT_FOUND
  const teamId = selectedTeamIdOf(actor.tenant)
  const admin = isAdminActor(actor)
  const rooms = await context.prisma.channel.findMany({
    where: {
      organizationId: actor.tenant.organizationId, deletedAt: null,
        AND: [channelInTeamWhere(teamId, teamViewerOf(actor))],
      ...(admin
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

const ConfigAspectSchema = z.enum(['access', 'computers', 'skills', 'memory', 'channels', 'telephone_voice'])
const ChannelActionSchema = z.enum(['add', 'remove'])

export const agentSettingsTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_agent_config_get', title: 'Read an agent’s configuration', effect: 'read',
    description: 'Read one configuration aspect of an agent (`aspect`: access, computers, skills, memory, channels or '
      + 'telephone_voice). Pass optional `query` with `access` or `skills` to filter tools or published skills.',
    inputSchema: {
      agentId,
      aspect: ConfigAspectSchema,
      query: z.string().trim().min(1).max(200).optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'agents_read')
      const aspect = ConfigAspectSchema.parse(input.aspect)
      if (aspect === 'telephone_voice') {
        if (!context.telephoneVoice) return AGENTS_UNAVAILABLE
        const admitted = await admitMcpAgentActor(context)
        if ('code' in admitted) return admitted
        try {
          return await context.telephoneVoice.get(admitted.actor, agentId.parse(input.agentId))
        } catch (error) {
          if (error instanceof AgentTelephoneVoiceError) return { code: error.code, error: error.message }
          throw error
        }
      }
      return withAgents(context, 'agents_read', async (_runtime, actor) => {
        const id = agentId.parse(input.agentId)
        if (aspect === 'access') {
          return readAgentAccess(context, actor, id, typeof input.query === 'string' ? input.query : undefined)
        }
        if (aspect === 'computers') {
          return readAgentComputers(context, actor, id)
        }
        if (aspect === 'skills') {
          const policy = await getAgentSkillPolicy(context.prisma, actor, id)
          const catalogue = await listPlatformSkills(context.prisma, PlatformSkillCatalogueQuerySchema.parse({
            limit: 20, ...(typeof input.query === 'string' ? { query: input.query } : {}),
          }), true)
          return { agentId: id, policy, catalogue: catalogue.data }
        }
        if (aspect === 'memory') {
          const admitted = await withMemoryAgent(context, actor, id)
          if (!('memories' in admitted)) return admitted
          return { agentId: id, ...await readAgentMemorySettings(admitted.memories, actor, id) }
        }
        return channelsOf(context, actor, id)
      })
    },
  },
  {
    name: 'nessie_agent_skills_set', title: 'Set an agent\'s skills', effect: 'write',
    description: 'Save which skills an agent may load, as its Skills tab does. Send the whole choice with the '
      + 'revision from nessie_agent_config_get (aspect skills): a newer save is refused. Each selection is a skill id '
      + 'with a load mode: available (loaded when needed), always (loaded on every run) or excluded.',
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
    name: 'nessie_agent_channel_set', title: 'Add or remove an agent from a team room', effect: 'write',
    effectForInput: ({ action }) => action === 'remove' ? 'delete' : 'write',
    description: 'Add (`action`: add, write runner) or remove (`action`: remove, delete runner) an agent on a team '
      + 'room as an organisation owner or admin. Direct messages and system conversations are refused.',
    inputSchema: { action: ChannelActionSchema, agentId, channelId },
    run: (context, input) => withAgents(context, 'agents_write', async (_runtime, actor) => {
      const action = ChannelActionSchema.parse(input.action)
      const id = agentId.parse(input.agentId)
      const roomId = channelId.parse(input.channelId)
      if (action === 'add') {
        await bindAgentToChannelAsPerson(context.prisma, actor, id, roomId)
        return { added: true, ...await channelsOf(context, actor, id) }
      }
      await unbindAgentFromChannelAsPerson(context.prisma, actor, id, roomId)
      return { removed: true, ...await channelsOf(context, actor, id) }
    }),
  },
]
