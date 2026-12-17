import { z } from 'zod'
import { WorkflowGraphV2Schema, WorkflowBindingV2Schema, WorkflowTicketPlanSchema, ScenarioModelPlanSchema } from './workflow-v2.js'

const uuid = z.string().uuid()
const name = z.string().trim().min(1).max(160)
const mutation = { idempotencyKey: uuid }
const edit = { ...mutation, expectedVersion: z.number().int().positive() }
const definition = { definitionId: uuid }
const revision = { revisionId: uuid }
const graph = { graph: WorkflowGraphV2Schema }
const ticket = { ticketId: uuid }
const run = { runId: uuid }
const control = { ...edit, ...run }
const context = { ticketId: uuid.optional(), workUnitId: uuid.optional() }
const command = <T extends z.ZodRawShape>(title: string, shape: T) => ({
  title, write: 'idempotencyKey' in shape, schema: z.object(shape).strict(),
})

export const workflowCommands = {
  workflow_schema_get: command('Get the workflow graph schema', {}),
  workflow_capabilities_list: command('List workflow capabilities', {}),
  workflow_list: command('List team workflows', { version: z.union([z.literal(1), z.literal(2)]).optional() }),
  workflow_get: command('Read a workflow', definition),
  workflow_create: command('Create a workflow', { ...mutation, ...graph, name }),
  workflow_clone: command('Copy a workflow', { ...edit, ...definition, name }),
  workflow_update: command('Save workflow changes', { ...edit, ...definition, ...graph, name }),
  workflow_validate: command('Validate a workflow', graph),
  workflow_diff: command('Compare workflow changes', { ...definition, ...graph, expectedVersion: edit.expectedVersion }),
  workflow_publish: command('Publish a workflow revision', { ...edit, ...definition }),
  workflow_revision_list: command('List published revisions', definition),
  workflow_revision_get: command('Read a published revision', revision),
  workflow_rollback: command('Restore a revision as a draft', { ...edit, ...definition, ...revision }),
  workflow_install: command('Install a published revision', { ...mutation, ...revision }),
  workflow_binding_set: command('Bind an installation', { ...mutation, installationId: uuid, selector: WorkflowBindingV2Schema }),
  workflow_binding_list: command('List workflow bindings', {}),
  workflow_binding_resolve: command('Resolve a workflow binding', { facts: WorkflowBindingV2Schema }),
  workflow_simulate: command('Simulate a workflow without side effects', { ...graph, ...context }),
  workflow_context_preview: command('Preview live ticket fields', { ...ticket, workUnitId: uuid.optional() }),
  workflow_model_resolve: command('Preview model selection', { ...context, plan: ScenarioModelPlanSchema }),
  workflow_run: command('Start a workflow', { ...mutation, installationId: uuid, ticketId: uuid.optional() }),
  workflow_run_get: command('Read a workflow run', run),
  workflow_pause: command('Pause a workflow run', control),
  workflow_resume: command('Resume a workflow run', control),
  workflow_retry: command('Retry a failed workflow step', control),
  workflow_cancel: command('Cancel a workflow run', control),
  workflow_plan_get: command('Read the ticket plan', ticket),
  workflow_plan_validate: command('Validate a ticket plan', { plan: WorkflowTicketPlanSchema }),
  workflow_plan_update: command('Save the ticket plan', {
    ...mutation, expectedVersion: z.number().int().nonnegative(), plan: WorkflowTicketPlanSchema,
  }),
  workflow_blockers_get: command('Read ticket dependencies', ticket),
  workflow_evidence_list: command('List work unit evidence', ticket),
  workflow_decision_explain: command('Explain a decision', { ...run, nodeId: z.string().min(1).max(512) }),
  workflow_approval_request: command('Request a human decision', { ...control, nodeId: z.string().min(1).max(512) }),
}
export type WorkflowCommandName = keyof typeof workflowCommands
export function isWorkflowCommand(key: string): key is WorkflowCommandName {
  return Object.hasOwn(workflowCommands, key)
}
