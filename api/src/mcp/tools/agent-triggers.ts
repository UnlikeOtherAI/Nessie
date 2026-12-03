import {
  AgentTriggerListQuerySchema, AgentTriggerMachineAccessEffectSchema, AgentTriggerRecordSchema,
  CreateAgentTriggerBodySchema as BaseCreateBodySchema,
  TRIGGER_CREATE_VISIBILITY_DESCRIPTION,
} from '@nessie/schemas'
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
const createShape = { ...BaseCreateBodySchema.shape,
  visibility: BaseCreateBodySchema.shape.visibility.describe(TRIGGER_CREATE_VISIBILITY_DESCRIPTION) }
const UpdateBodySchema = UpdateAgentTriggerBodySchema.omit({ webhookSigningSecret: true }).strict()
const updateShape = { ...UpdateBodySchema.shape,
  visibility: UpdateBodySchema.shape.visibility.describe(
    'Omit to keep the trigger’s existing scope, or pass its current value. '
    + 'To change it from private to team-wide or from team-wide to private, open the trigger in Nessie.',
  ) }

const TriggerResultSchema = AgentTriggerRecordSchema.extend({ page: z.string() })
const triggerResult = <T extends z.infer<typeof AgentTriggerRecordSchema>>(trigger: T) => ({
  ...trigger, page: `/admin/automations/triggers/${trigger.id}`,
})

const CONFIG_HELP = '`config` is the trigger type\'s own settings, the object the Triggers tab saves; read an existing '
  + 'trigger with nessie_agent_triggers_list for its shape. A refused field is named in details.refusals.'

export const agentTriggerTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_agent_triggers_list', title: 'List an agent\'s triggers', effect: 'read',
    description: 'List the agent’s team-wide triggers and your own private triggers, with scope, settings and timing. '
      + 'Set live to leave out finished one-off schedules.',
    inputSchema: { agentId, live: z.boolean().optional() },
    outputSchema: { agentId, triggers: z.array(TriggerResultSchema) },
    run: (context, input) => withAgents(context, 'agents_read', async (runtime, actor) => {
      const id = agentId.parse(input.agentId)
      const holder = await admitAgentTriggerRead(runtime.triggers, actor, id)
      const query = AgentTriggerListQuerySchema.parse(input.live === true ? { state: 'live' } : {})
      const records = await listAgentTriggers(context.prisma, id, holder, query)
      return { agentId: id, triggers: records.map(triggerResult) }
    }),
  },
  {
    name: 'nessie_agent_trigger_create', title: 'Add a trigger to an agent', effect: 'write',
    description: 'Add a trigger that wakes an agent, as its Triggers tab does: a schedule or interval, a webhook, '
      + 'an event, or a ticket or document change. For ordinary automatic runs, private triggers use their owner’s '
      + 'access and team-wide triggers use the agent’s access. ' + CONFIG_HELP,
    inputSchema: { agentId, ...createShape },
    outputSchema: { created: z.literal(true), trigger: TriggerResultSchema },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      const { agentId: raw, ...body } = input
      const id = agentId.parse(raw)
      const holder = await admitAgentTriggerCreate(runtime.triggers, actor, id)
      const parsed = CreateBodySchema.safeParse(body)
      if (!parsed.success) return { code: 'VALIDATION_ERROR', error: 'The trigger is not valid.',
        details: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })) }
      const trigger = await createAgentTriggerAsPerson(runtime.triggers, actor, id, holder, parsed.data)
      return { created: true, trigger: triggerResult(trigger) }
    }),
  },
  {
    name: 'nessie_agent_trigger_update', title: 'Change an agent\'s trigger', effect: 'write',
    description: 'Change a trigger, as its row on the Triggers tab does: its name, description, whether it is on, '
      + 'its settings, where it posts or when it next runs. Omit a field to keep it. '
      + 'Use null to clear a nullable field. Change who it is for in Nessie. '
      + CONFIG_HELP,
    inputSchema: { triggerId, ...updateShape },
    outputSchema: { updated: z.literal(true), trigger: TriggerResultSchema.extend({
      machineAccess: AgentTriggerMachineAccessEffectSchema.optional(),
    }) },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      const { triggerId: raw, ...body } = input
      const admitted = await admitAgentTriggerChange(runtime.triggers, actor, triggerId.parse(raw))
      const parsed = UpdateBodySchema.safeParse(body)
      if (!parsed.success) return { code: 'VALIDATION_ERROR', error: 'The change is not valid.',
        details: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })) }
      const updated = await updateAgentTriggerAsPerson(runtime.triggers, actor, admitted, parsed.data, 'paired_mcp')
      return { updated: true, trigger: triggerResult(updated) }
    }),
  },
  {
    name: 'nessie_agent_trigger_delete', title: 'Delete an agent\'s trigger', effect: 'delete',
    description: 'Delete a trigger. One that has already fired keeps its history and is refused: turn it off '
      + 'with nessie_agent_trigger_update instead.',
    inputSchema: { triggerId },
    outputSchema: { deleted: z.literal(true), triggerId },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      const { scope } = await admitAgentTriggerChange(runtime.triggers, actor, triggerId.parse(input.triggerId))
      await deleteAgentTriggerAsPerson(runtime.triggers, actor, scope)
      return { deleted: true, triggerId: scope.triggerId }
    }),
  },
]
