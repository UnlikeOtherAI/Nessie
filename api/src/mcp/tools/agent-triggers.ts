import { AgentTriggerListQuerySchema, CreateAgentTriggerBodySchema as BaseCreateBodySchema } from '@nessie/schemas'
import { listAgentTriggers } from '@nessie/team-admin'
import { z } from 'zod'

import { UpdateAgentTriggerBodySchema } from '../../contracts/triggers.js'
import {
  admitAgentTriggerChange, admitAgentTriggerCreate, admitAgentTriggerRead, createAgentTriggerAsPerson,
  deleteAgentTriggerAsPerson, updateAgentTriggerAsPerson,
} from '../../services/agent-trigger-writes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { agentId, withAgents } from './agents.js'

/*
 * What wakes an agent — its schedules, webhooks, events, and ticket and
 * document triggers — as tools (docs/standards/paired-agents.md → "Agents").
 * Each calls the function the Triggers tab's routes call
 * (`agent-trigger-writes.ts`): an organisation owner or admin manages an
 * ordinary agent's triggers, a person their own Personal Assistant's. A
 * private trigger fires as its owner. A webhook's signing secret is typed
 * by a person and never passes through here.
 */

const triggerId = z.string().uuid().describe('A trigger id from nessie_agent_triggers_list.')

// The Triggers tab's own body, less the signing secret.
const CreateBodySchema = BaseCreateBodySchema.strict()
const createShape = BaseCreateBodySchema.shape
const UpdateBodySchema = UpdateAgentTriggerBodySchema.omit({ webhookSigningSecret: true }).strict()
const updateShape = UpdateBodySchema.shape

const CONFIG_HELP = '`config` is the trigger type\'s own settings, the object the Triggers tab saves; read an existing '
  + 'trigger with nessie_agent_triggers_list for its shape. A refused field is named in details.refusals.'

export const agentTriggerTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_agent_triggers_list', title: 'List an agent\'s triggers', effect: 'read',
    description: 'List what wakes an agent, as its Triggers tab shows it: each trigger\'s type, name, whether it '
      + 'is on, who it is for, its settings, where it posts and when it next runs. '
      + 'Set live to leave out finished one-off schedules.',
    inputSchema: { agentId, live: z.boolean().optional() },
    run: (context, input) => withAgents(context, 'agents_read', async (runtime, actor) => {
      const id = agentId.parse(input.agentId)
      const holder = await admitAgentTriggerRead(runtime.triggers, actor, id)
      const query = AgentTriggerListQuerySchema.parse(input.live === true ? { state: 'live' } : {})
      return { agentId: id, triggers: await listAgentTriggers(context.prisma, id, holder, query) }
    }),
  },
  {
    name: 'nessie_agent_trigger_create', title: 'Add a trigger to an agent', effect: 'write',
    description: 'Add a trigger that wakes an agent, as its Triggers tab does: a schedule or interval, a webhook, '
      + 'an event, or a ticket or document change. Private triggers run as their owner and team-wide triggers '
      + 'run as the agent. ' + CONFIG_HELP,
    inputSchema: { agentId, ...createShape },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      const { agentId: raw, ...body } = input
      const id = agentId.parse(raw)
      const holder = await admitAgentTriggerCreate(runtime.triggers, actor, id)
      const parsed = CreateBodySchema.safeParse(body)
      if (!parsed.success) return { code: 'VALIDATION_ERROR', error: 'The trigger is not valid.',
        details: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })) }
      return { created: true, trigger: await createAgentTriggerAsPerson(runtime.triggers, actor, id, holder,
        parsed.data) }
    }),
  },
  {
    name: 'nessie_agent_trigger_update', title: 'Change an agent\'s trigger', effect: 'write',
    description: 'Change a trigger, as its row on the Triggers tab does: its name, description, whether it is on, '
      + 'who it is for, its settings, where it posts or when it next runs. Omit a field to keep it. '
      + 'Use null to clear an optional field. '
      + CONFIG_HELP,
    inputSchema: { triggerId, ...updateShape },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      const { triggerId: raw, ...body } = input
      const admitted = await admitAgentTriggerChange(runtime.triggers, actor, triggerId.parse(raw))
      const parsed = UpdateBodySchema.safeParse(body)
      if (!parsed.success) return { code: 'VALIDATION_ERROR', error: 'The change is not valid.',
        details: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })) }
      const updated = await updateAgentTriggerAsPerson(runtime.triggers, actor, admitted, parsed.data)
      return { updated: true, trigger: updated }
    }),
  },
  {
    name: 'nessie_agent_trigger_delete', title: 'Delete an agent\'s trigger', effect: 'delete',
    description: 'Delete a trigger. One that has already fired keeps its history and is refused: turn it off '
      + 'with nessie_agent_trigger_update instead.',
    inputSchema: { triggerId },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      const { scope } = await admitAgentTriggerChange(runtime.triggers, actor, triggerId.parse(input.triggerId))
      await deleteAgentTriggerAsPerson(runtime.triggers, actor, scope)
      return { deleted: true, triggerId: scope.triggerId }
    }),
  },
]
