import {
  AgentTriggerListQuerySchema, AgentTriggerRecordSchema, readRepositorySource, repositoryCallbackLabel,
  RepositoryFeedbackHistorySchema, PaginationParamsSchema,
  CreateAgentTriggerBodySchema as BaseCreateBodySchema,
  TRIGGER_CREATE_VISIBILITY_DESCRIPTION,
} from '@nessie/schemas'
import { getAgentTriggerForHolder, listAgentTriggers } from '@nessie/team-admin'
import { selectedTeamIdOf } from '@nessie/db'
import { z } from 'zod'

import { UpdateAgentTriggerBodySchema } from '../../contracts/triggers.js'
import {
  admitAgentTriggerChange, admitAgentTriggerCreate, admitAgentTriggerRead, createAgentTriggerAsPerson,
  deleteAgentTriggerAsPerson, requireOrganizationManager, updateAgentTriggerAsPerson,
} from '../../services/agent-trigger-writes.js'
import { listTriggerDeliveryHistory } from '../../services/trigger-history.js'
import { readRepositoryFeedbackTrigger } from '../../services/repository-feedback-history.js'
import { triggerOperationScope } from '../../services/trigger-operation-scope.js'
import { listTriggerIndex, triggerIndexWhere } from '../../services/trigger-index.js'
import { mapTriggerRecord, TRIGGER_ADMIN_AUDIENCE } from '../../services/trigger-shared.js'
import type { McpToolDefinition } from '../tool-context.js'
import { agentId, withAgents } from './agents.js'

const triggerId = z.string().uuid().describe('A trigger id from nessie_agent_triggers_list.')

const CreateBodySchema = BaseCreateBodySchema.strict()
const UpdateBodySchema = UpdateAgentTriggerBodySchema.omit({ webhookSigningSecret: true }).strict()

const TriggerResultSchema = AgentTriggerRecordSchema.extend({ page: z.string() })
const triggerResult = <T extends Pick<z.infer<typeof AgentTriggerRecordSchema>, 'id'>>(trigger: T) => ({
  ...trigger, page: `/admin/automations/triggers/${trigger.id}`,
})

const TriggerActionSchema = z.enum(['create', 'update', 'delete'])

const CONFIG_HELP = '`config` is the trigger type\'s own settings, the object the Triggers tab saves; read an existing '
  + 'trigger with nessie_agent_triggers_list for its shape. A refused field is named in details.refusals.'

type TriggerActor = import('@nessie/schemas').AuthorizedActionContext
const viewerFor = (actor: TriggerActor) => ({ organizationId: actor.tenant.organizationId,
  userId: actor.actor.actorId, teamId: selectedTeamIdOf(actor.tenant) })

export const agentTriggerTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_trigger_get', title: 'Read a trigger', effect: 'read',
    description: 'Read a visible trigger on the named agent in the selected team, including its scheduled failures.',
    inputSchema: { agentId: agentId.optional(), triggerId },
    outputSchema: { trigger: TriggerResultSchema },
    run: (context, input) => withAgents(context, 'agents_read', async (runtime, actor) => {
      const requested = triggerId.parse(input.triggerId)
      if (!input.agentId) {
        requireOrganizationManager(actor)
        const row = await context.prisma.agentTrigger.findFirst({ where: { id: requested, agentId: null,
          workflowInstallationId: { not: null }, AND: [triggerIndexWhere(viewerFor(actor))] } })
        return row ? { trigger: triggerResult(mapTriggerRecord(row, TRIGGER_ADMIN_AUDIENCE)) }
          : { code: 'NOT_FOUND', error: 'Trigger not found' }
      }
      const id = agentId.parse(input.agentId)
      const holder = await admitAgentTriggerRead(runtime.triggers, actor, id)
      const trigger = await getAgentTriggerForHolder(context.prisma, id, requested, holder)
      return trigger ? { trigger: triggerResult(trigger) } : { code: 'NOT_FOUND', error: 'Trigger not found' }
    }),
  },
  {
    name: 'nessie_trigger_list', title: 'List selected-team triggers', effect: 'read',
    description: 'List agent and workflow triggers in the selected team, including consecutive failures.',
    inputSchema: { agentId: agentId.optional(), live: z.boolean().optional(), limit: PaginationParamsSchema.shape.limit,
      cursor: PaginationParamsSchema.shape.cursor },
    run: (context, input) => withAgents(context, 'agents_read', async (runtime, actor) => {
      if (input.agentId) {
        const id = agentId.parse(input.agentId)
        const holder = await admitAgentTriggerRead(runtime.triggers, actor, id)
        const query = AgentTriggerListQuerySchema.parse(input.live === true ? { state: 'live' } : {})
        const records = await listAgentTriggers(context.prisma, id, holder, query)
        return { agentId: id, triggers: records.map(triggerResult) }
      }
      requireOrganizationManager(actor)
      const page = await listTriggerIndex(context.prisma, viewerFor(actor),
        PaginationParamsSchema.parse({ limit: input.limit, cursor: input.cursor }), actor)
      return { triggers: page.data.map(triggerResult), pagination: page.meta }
    }),
  },
  {
    name: 'nessie_agent_triggers_list', title: 'List an agent\'s triggers', effect: 'read',
    description: 'List the selected team’s visible agent triggers, timing and consecutive failures. '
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
    name: 'nessie_repository_feedback_history', title: 'Read repository feedback history', effect: 'read',
    description: 'Read the delivery status of a connected repository trigger in the selected team. '
      + 'Use the returned trigger page to review delivery history or repair the saved sender.',
    inputSchema: { triggerId, limit: PaginationParamsSchema.shape.limit, cursor: PaginationParamsSchema.shape.cursor },
    run: (context, input) => withAgents(context, 'agents_read', async (_runtime, actor) => {
      const id = triggerId.parse(input.triggerId)
      const readable = await readRepositoryFeedbackTrigger(context.prisma, actor, id)
      if (!readable) return { code: 'TRIGGER_NOT_FOUND', error: 'Trigger not found' }
      const page = await listTriggerDeliveryHistory(context.prisma, triggerOperationScope(actor, id),
        PaginationParamsSchema.parse({ limit: input.limit, cursor: input.cursor }), readable.where)
      if (!page) return { code: 'TRIGGER_NOT_FOUND', error: 'Trigger not found' }
      return { triggerId: id, page: triggerResult({ id }).page, needsRepair: !!readable.source.needsRepair,
        deliveries: page.data.flatMap(row => {
          const parsed = RepositoryFeedbackHistorySchema.safeParse(row.payload)
          return parsed.success ? [{ id: row.id, at: row.createdAt, ...parsed.data }] : []
        }), pagination: page.meta }
    }),
  },
  {
    name: 'nessie_agent_trigger_write', title: 'Create, update or delete an agent trigger', effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    description: 'Create (`action`: create with `agentId` and trigger fields), update (`action`: update with '
      + '`triggerId` and changed fields), or delete (`action`: delete with `triggerId`, uses the delete runner; '
      + 'repository triggers retain history and require separate removal of the named host webhook). '
      + 'To change visibility, open the trigger in Nessie. ' + CONFIG_HELP,
    inputSchema: {
      action: TriggerActionSchema,
      agentId: agentId.optional(),
      triggerId: triggerId.optional(),
      ...Object.fromEntries(Object.entries(UpdateBodySchema.shape).map(([k, v]) => [k, v.optional()])),
      type: BaseCreateBodySchema.shape.type.optional(),
      visibility: BaseCreateBodySchema.shape.visibility.optional().describe(TRIGGER_CREATE_VISIBILITY_DESCRIPTION),
      conversation: BaseCreateBodySchema.shape.conversation.describe('Create only. In an agent\'s DM with one '
        + 'person, a standing trigger reports into a conversation of its own (`own`, the default) or into the thread '
        + 'named by `targetThreadId` (`here`, which needs that thread).'),
    },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      const { action: rawAction, agentId: rawAgentId, triggerId: rawTriggerId, ...body } = input
      const action = TriggerActionSchema.parse(rawAction)
      if (action === 'create') {
        const id = agentId.parse(rawAgentId)
        const holder = await admitAgentTriggerCreate(runtime.triggers, actor, id)
        const parsed = CreateBodySchema.safeParse(body)
        if (!parsed.success) {
          return {
            code: 'VALIDATION_ERROR', error: 'The trigger is not valid.',
            details: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
          }
        }
        const trigger = await createAgentTriggerAsPerson(runtime.triggers, actor, id, holder, parsed.data)
        return { created: true, trigger: triggerResult(trigger) }
      }
      if (action === 'update') {
        const admitted = await admitAgentTriggerChange(runtime.triggers, actor, triggerId.parse(rawTriggerId))
        const parsed = UpdateBodySchema.safeParse(body)
        if (!parsed.success) {
          return {
            code: 'VALIDATION_ERROR', error: 'The change is not valid.',
            details: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
          }
        }
        const updated = await updateAgentTriggerAsPerson(runtime.triggers, actor, admitted, parsed.data, 'paired_mcp')
        return { updated: true, trigger: triggerResult(updated) }
      }
      const { scope, trigger } = await admitAgentTriggerChange(runtime.triggers, actor, triggerId.parse(rawTriggerId))
      await deleteAgentTriggerAsPerson(runtime.triggers, actor, scope)
      const source = readRepositorySource(trigger.config)
      return { deleted: true, triggerId: scope.triggerId, ...(source ? {
        removeWebhookSeparately: { repository: source.host + '/' + source.repository,
          hook: repositoryCallbackLabel(source, scope.triggerId) },
      } : {}) }
    }),
  },
]
