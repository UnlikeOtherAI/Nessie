import { parametersOf } from './builtin-tool-parameters.js'
import { workflowCommands, WORKFLOW_CLASSIFIER_LIMITS, WORKFLOW_EXECUTABLE_STEP_TYPE_IDS } from '@nessie/schemas'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

// The bounds an agent is told are the contract's own, so they cannot drift from it.
const CLASSIFIER_OPTIONS = `${WORKFLOW_CLASSIFIER_LIMITS.minOptions} to ${WORKFLOW_CLASSIFIER_LIMITS.maxOptions}`
const CLASSIFIER_LEVELS = `${WORKFLOW_CLASSIFIER_LIMITS.minLevels} to ${WORKFLOW_CLASSIFIER_LIMITS.maxLevels}`

const WorkflowGraphParameter = {
  type: 'object',
  description: 'Executable workflow graph. Each step has id, type, optional title, input, when, and branch. '
    + 'Steps run in list order.',
  properties: {
    steps: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          type: { type: 'string', enum: [...WORKFLOW_EXECUTABLE_STEP_TYPE_IDS] },
          title: { type: 'string' },
          input: { type: 'object', description: 'agent/agent_task require agentId and use prompt for the task; '
            + 'tool/tool_call require toolName; environment_launch requires templateId or templateBindingKey; '
            + 'message_send requires body; transform requires a JMESPath expression. '
            + 'classify is a classifier step: it answers one question and the workflow takes the path of that '
            + 'answer. It requires instructions and kind (choice, yes_no, or score). choice needs options '
            + `[{ id, label, description }] (${CLASSIFIER_OPTIONS}) and may set minimumConfidence 0-100, which `
            + 'adds the outcome "unsure". yes_no has the outcomes "yes" and "no" and may set threshold 1-99 '
            + `(default 50), yesMeans, and noMeans. score needs levels (${CLASSIFIER_LEVELS} rubric labels, `
            + 'lowest first) and bands [{ id, label, from }] that split the 0-100 score, the first from 0; each '
            + 'band id is an outcome. Optional source is what the classifier reads (a binding or text; by '
            + 'default the run input and every earlier step output). Optional stopOutcomes lists the outcome '
            + 'ids that deliberately end their path with no steps; at least one outcome must continue. '
            + 'Manual checklist steps belong to todo_start, not a workflow graph.' },
          when: { type: 'string' },
          branch: {
            type: 'object',
            description: 'Puts this step on one outcome of an earlier classify step: it runs only when that '
              + 'step chose this outcome and is skipped otherwise. Omit it for steps before any classify step. '
              + 'A classify step ends the path it is on, so every step after it needs a branch on one of its '
              + 'outcomes (or on an outcome of a classify step nested under one). Paths never join again, and a '
              + 'step can only bind the output of steps on its own path or the paths above it.',
            properties: {
              step: { type: 'string', description: 'The id of the classify step.' },
              outcome: { type: 'string', description: 'One of its outcome ids that is not in stopOutcomes.' },
            },
            required: ['step', 'outcome'],
          },
        },
        required: ['id', 'type'],
      },
    },
  },
  required: ['steps'],
} as const

const legacyWorkflowTools: BuiltinToolDefinition[] = [
  {
    id: 'workflow_list',
    category: 'workflows',
    summary: 'List workflows available to administer.',
    label: 'List Workflows',
    description:
      'List workflow names and IDs in this organization. Use it before workflow_install or workflow_preview when you do not already have an ID.',
    parameters: {
      type: 'object',
      properties: {
        cursor: { type: 'string' },
        direction: { type: 'string', enum: ['forward', 'backward'] },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
    safe: true,
  },
  {
    id: 'workflow_create',
    personalAssistantOnly: true,
    projectOperator: true,
    requiresLiveRequester: true,
    category: 'workflows',
    summary: 'Create a validated workflow template.',
    label: 'Create Workflow',
    description:
      'Create a workflow from executable steps. The graph is checked with the same validator as Admin. '
      + 'Use workflow_install next, then workflow_trigger_create to choose how it starts.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        graph: WorkflowGraphParameter,
        bindingSchema: { type: 'object' },
        variableSchema: { type: 'object' },
        requiredEnvironmentTemplateIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['name', 'graph'],
    },
    safe: false,
  },
  {
    id: 'workflow_update',
    personalAssistantOnly: true,
    projectOperator: true,
    requiresLiveRequester: true,
    category: 'workflows',
    summary: 'Update a validated workflow template.',
    label: 'Update Workflow',
    description:
      'Update a workflow through the same validation and optimistic version check as Admin. '
      + 'List workflows first if you need its ID and version.',
    parameters: {
      type: 'object',
      properties: {
        workflowTemplateId: { type: 'string' },
        expectedVersion: { type: 'integer', minimum: 1 },
        name: { type: 'string' },
        description: { type: 'string' },
        graph: WorkflowGraphParameter,
        bindingSchema: { type: 'object' },
        variableSchema: { type: 'object' },
        requiredEnvironmentTemplateIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['workflowTemplateId', 'name', 'graph'],
    },
    safe: false,
  },
  {
    id: 'workflow_install',
    personalAssistantOnly: true,
    projectOperator: true,
    requiresLiveRequester: true,
    category: 'workflows',
    summary: 'Install a workflow template so it can run.',
    label: 'Install Workflow',
    description:
      'Create an installation pinned to the current template version. Use this before adding a trigger. '
      + 'Bindings must use existing secret references, never plaintext credentials.',
    parameters: {
      type: 'object',
      properties: {
        workflowTemplateId: { type: 'string' },
        channelId: { type: 'string' },
        status: { type: 'string', enum: ['active', 'draft', 'paused', 'disabled'] },
        active: { type: 'boolean' },
        config: { type: 'object' },
        resolvedBindings: { type: 'object' },
        concurrency: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1 },
            onOverlap: { type: 'string', enum: ['skip', 'queue', 'parallel'] },
          },
        },
      },
      required: ['workflowTemplateId'],
    },
    safe: false,
  },
  {
    id: 'workflow_trigger_create',
    personalAssistantOnly: true,
    projectOperator: true,
    requiresLiveRequester: true,
    category: 'scheduling',
    summary: 'Choose how an installed workflow starts.',
    label: 'Create Workflow Trigger',
    description:
      'Add exactly one workflow trigger: manual, one-off or cron scheduled, fixed interval, webhook, or event. '
      + 'For scheduled triggers use config { mode:"once", at } or { cron, timezone }; for intervals use { interval_minutes, until? }.',
    parameters: {
      type: 'object',
      properties: {
        workflowInstallationId: { type: 'string' },
        type: { type: 'string', enum: ['manual', 'scheduled', 'interval', 'webhook', 'event'] },
        name: { type: 'string' },
        description: { type: 'string' },
        enabled: { type: 'boolean' },
        nextRunAt: { type: 'string' },
        config: { type: 'object' },
      },
      required: ['workflowInstallationId', 'type'],
    },
    safe: false,
  },
  {
    id: 'workflow_preview',
    category: 'workflows',
    summary: 'Post a live workflow diagram to this conversation.',
    label: 'Share Workflow Preview',
    description:
      'Post a compact live workflow preview in this chat. Tapping it opens the full diagram, '
      + 'and the card includes an Admin link to edit the workflow.',
    parameters: {
      type: 'object',
      properties: {
        workflowTemplateId: { type: 'string' },
      },
      required: ['workflowTemplateId'],
    },
    safe: false,
  },
  {
    id: 'workflow_run',
    personalAssistantOnly: true,
    projectOperator: true,
    requiresLiveRequester: true,
    category: 'workflows',
    summary: 'Start an installed workflow in this conversation.',
    label: 'Run Workflow',
    description:
      'Start an installed workflow using the same channel entitlement and overlap policy as Run now in Admin.',
    parameters: {
      type: 'object',
      properties: {
        workflowInstallationId: { type: 'string' },
        input: { type: 'object' },
      },
      required: ['workflowInstallationId'],
    },
    safe: false,
  },
  {
    id: 'workflow_run_status',
    category: 'workflows',
    summary: 'Read an entitled workflow run’s status.',
    label: 'Get Workflow Run Status',
    description:
      'Read a workflow run and its step statuses without exposing its inputs, outputs, or secret bindings.',
    parameters: {
      type: 'object',
      properties: {
        workflowRunId: { type: 'string' },
      },
      required: ['workflowRunId'],
    },
    safe: true,
  },
]

export const WORKFLOW_AUTHORING_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  ...legacyWorkflowTools.filter(tool => !Object.hasOwn(workflowCommands, tool.id)),
  ...Object.entries(workflowCommands).map(([id, command]): BuiltinToolDefinition => {
    const legacy = legacyWorkflowTools.find(tool => tool.id === id)
    const parameters = parametersOf(command.schema.shape)
    if (legacy) {
      const v1 = legacy.parameters.properties
      const v2 = parameters.properties
      parameters.properties = { ...v1, ...v2, ...(v1.graph ? { graph: { anyOf: [v1.graph, v2.graph] } } : {}) }
      parameters.required = parameters.required?.filter(key => legacy.parameters.required?.includes(key))
    }
    return {
      id, label: command.title, category: 'workflows', summary: command.title,
      description: command.title + (legacy ? '. For a legacy sequential workflow use its original template or installation arguments.' : ''),
      parameters, safe: !command.write,
      // The handler rechecks the acting person and project operator grant on every write.
      ...(command.write ? { personalAssistantOnly: true, projectOperator: true, requiresLiveRequester: true } : {}),
    }
  }),
]
