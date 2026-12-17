import type {
  AgentRecord,
  ChannelRecord,
  ToolDescriptor,
  WorkflowStepSamplesRecord,
  WorkflowTemplateRecord,
} from '../../src/lib/api-client'

/**
 * The organisation the workflow designer fixture draws: three top-level
 * agents (plus a Personal Assistant and a sub-agent the step menu must leave
 * out), two rooms, the six workflow tools (plus one tool the runner cannot
 * execute, left out the same way), and four saved workflows — one that fits
 * a window, one far wider than any window, one authored by an agent with no
 * canvas positions, and one with a recorded test run.
 */

export const ORG = '60000000-0000-4000-8000-000000000001'
export const TEAM = '60000000-0000-4000-8000-000000000002'
export const PROJECT = '60000000-0000-4000-8000-000000000003'
export const USER = '60000000-0000-4000-8000-000000000004'

export const TEMPLATE_IDS = {
  legacy: '61000000-0000-4000-8000-000000000003',
  saved: '61000000-0000-4000-8000-000000000001',
  wide: '61000000-0000-4000-8000-000000000002',
} as const

const now = '2026-10-06T09:00:00.000Z'

const agent = (id: string, name: string, role: string, extra: Partial<AgentRecord> = {}): AgentRecord => ({
  id,
  name,
  channelIds: [],
  owner: null,
  ownerUserId: null,
  role,
  status: 'active',
  teamId: TEAM,
  ...extra,
} as AgentRecord)

export const agents: AgentRecord[] = [
  agent('62000000-0000-4000-8000-000000000001', 'Release Scout', 'Watches release pages'),
  agent('62000000-0000-4000-8000-000000000002', 'Platform Writer', 'Writes announcements'),
  agent('62000000-0000-4000-8000-000000000003', 'Ops Reviewer', 'Reviews changes'),
  agent('62000000-0000-4000-8000-000000000004', 'Personal Assistant', 'Assistant', {
    agentKind: 'personal_assistant',
    systemManaged: true,
  }),
  agent('62000000-0000-4000-8000-000000000005', 'Scout helper', 'Sub-agent', {
    parentAgentId: '62000000-0000-4000-8000-000000000001',
  } as Partial<AgentRecord>),
]

const channel = (id: string, label: string): ChannelRecord => ({
  defaultThreadId: `63000000-0000-4000-8000-00000000000${id.slice(-1)}`,
  id,
  label,
  organizationId: ORG,
  projectId: PROJECT,
  projectName: 'Platform',
  teamId: TEAM,
  teamName: 'Engineering',
  type: 'standard',
  visibility: 'public',
} as ChannelRecord)

export const channels: ChannelRecord[] = [
  channel('64000000-0000-4000-8000-000000000001', 'platform'),
  channel('64000000-0000-4000-8000-000000000002', 'releases'),
]

const tool = (id: string, label: string, description: string, safe = true): ToolDescriptor => ({
  builtin: true,
  description,
  enabled: true,
  id,
  label,
  safe,
} as ToolDescriptor)

export const tools: ToolDescriptor[] = [
  tool('web_fetch', 'Fetch a web page', 'Reads a page and returns its text.'),
  tool('web_search', 'Search the web', 'Searches the web and returns results.'),
  tool('change_detect', 'Detect a change', 'Compares a value with the one it saw last time.'),
  tool('state_get', 'Read saved value', 'Reads a value this workflow saved earlier.'),
  tool('state_put', 'Save a value', 'Saves a value for a later run.'),
  tool('message_send', 'Send a message', 'Posts a message into a room.', false),
  tool('send_email', 'Send an email', 'Not executable by the workflow runner.'),
]

type Step = WorkflowTemplateRecord['graph']['steps'][number]

const designer = (
  config: Record<string, unknown>,
  outgoingNodeIds: string[],
  position: { x: number; y: number },
  sourceId: string,
  meta?: string,
) => ({ config, meta, outgoingNodeIds, position, sourceId })

const step = (
  id: string,
  type: string,
  title: string,
  input: Record<string, unknown>,
  canvas?: ReturnType<typeof designer>,
): Step => ({
  id,
  input: canvas ? { ...input, workflowDesigner: canvas } : input,
  title,
  type,
})

const template = (
  id: string,
  name: string,
  steps: Step[],
  triggers: unknown,
): WorkflowTemplateRecord => ({
  bindingSchema: {},
  createdAt: now,
  createdByActorId: USER,
  createdByActorType: 'user',
  graph: { steps },
  id,
  name,
  organizationId: ORG,
  requiredEnvironmentTemplateIds: [],
  source: 'authored',
  triggers,
  updatedAt: now,
  variableSchema: {},
  version: 3,
} as WorkflowTemplateRecord)

const trigger = (id: string, type: string, targetNodeIds: string[], position: { x: number; y: number }) => ({
  config: {},
  id,
  meta: type,
  name: `${type[0]!.toUpperCase()}${type.slice(1)} trigger`,
  position,
  sourceId: type,
  targetNodeIds,
  title: `${type[0]!.toUpperCase()}${type.slice(1)} trigger`,
  type,
})

const PLATFORM = channels[0]!.id
const SCOUT = agents[0]!.id

// Five steps in a row: the whole chain is about 1,400 px wide, so on a laptop
// the last step sits past the edge of the canvas.
export const savedTemplate = template(TEMPLATE_IDS.saved, 'Kubernetes release watch', [
  step('fetch', 'tool_call', 'Fetch releases page', { toolName: 'web_fetch', url: 'https://kubernetes.io/releases/' },
    designer({ toolName: 'web_fetch', url: 'https://kubernetes.io/releases/' }, ['pick'], { x: 380, y: 160 }, 'web_fetch', 'safe')),
  step('pick', 'transform', 'Pick latest version', { expression: 'steps.fetch.output.result.items[0].title' },
    designer({ expression: 'steps.fetch.output.result.items[0].title' }, ['changed'], { x: 680, y: 160 }, 'transform')),
  step('changed', 'tool_call', 'Did it change?', { key: 'k8s-latest', toolName: 'change_detect', value: '{{steps.pick.output}}' },
    designer({ key: 'k8s-latest', toolName: 'change_detect', value: '{{steps.pick.output}}' }, ['tell'], { x: 980, y: 160 }, 'change_detect', 'safe')),
  step('tell', 'agent_task', 'Tell #platform', { agentId: SCOUT, channelId: PLATFORM, prompt: 'A new Kubernetes minor shipped. Summarise what changed for #platform.' },
    designer({ agentId: SCOUT, channelId: PLATFORM, prompt: 'A new Kubernetes minor shipped. Summarise what changed for #platform.' }, [], { x: 1280, y: 160 }, SCOUT, 'Watches release pages')),
], [trigger('start', 'scheduled', ['fetch'], { x: 80, y: 160 })])

// Nine steps across 2,600 px and two rows: nothing short of panning or
// zooming out shows the whole of it.
export const wideTemplate = template(TEMPLATE_IDS.wide, 'Weekly project risk review', [
  step('read', 'tool_call', 'Read last review', { key: 'risk-review', toolName: 'state_get' },
    designer({ key: 'risk-review', toolName: 'state_get' }, ['search'], { x: 340, y: 120 }, 'state_get', 'safe')),
  step('search', 'tool_call', 'Search incident reports', { query: 'incident report site:status.example.com', toolName: 'web_search' },
    designer({ query: 'incident report site:status.example.com', toolName: 'web_search' }, ['fetch'], { x: 660, y: 120 }, 'web_search', 'safe')),
  step('fetch', 'tool_call', 'Fetch the board', { toolName: 'web_fetch', url: 'https://board.example.com/risk' },
    designer({ toolName: 'web_fetch', url: 'https://board.example.com/risk' }, ['shape'], { x: 980, y: 120 }, 'web_fetch', 'safe')),
  step('shape', 'transform', 'Shape the findings', { expression: 'steps.fetch.output.result.items[].{title: title, owner: owner}' },
    designer({ expression: 'steps.fetch.output.result.items[].{title: title, owner: owner}' }, ['review'], { x: 1300, y: 120 }, 'transform')),
  step('review', 'agent_task', 'Review the risks', { agentId: agents[2]!.id, channelId: PLATFORM, prompt: 'Review this week\'s risks and rank them.' },
    designer({ agentId: agents[2]!.id, channelId: PLATFORM, prompt: 'Review this week\'s risks and rank them.' }, ['write'], { x: 1620, y: 120 }, agents[2]!.id, 'Reviews changes')),
  step('write', 'agent_task', 'Write the summary', { agentId: agents[1]!.id, channelId: PLATFORM, prompt: 'Write the weekly risk summary.' },
    designer({ agentId: agents[1]!.id, channelId: PLATFORM, prompt: 'Write the weekly risk summary.' }, ['save'], { x: 1940, y: 460 }, agents[1]!.id, 'Writes announcements')),
  step('save', 'tool_call', 'Save this review', { key: 'risk-review', toolName: 'state_put', value: '{{steps.write.output}}' },
    designer({ key: 'risk-review', toolName: 'state_put', value: '{{steps.write.output}}' }, ['post'], { x: 2260, y: 460 }, 'state_put', 'safe')),
  step('post', 'tool_call', 'Post to #platform', { body: '{{steps.write.output}}', channelId: PLATFORM, toolName: 'message_send' },
    designer({ body: '{{steps.write.output}}', channelId: PLATFORM, toolName: 'message_send' }, [], { x: 2580, y: 460 }, 'message_send', 'restricted')),
], [trigger('weekly', 'scheduled', ['read'], { x: 40, y: 120 })])

// Written by the Personal Assistant: a plain sequence with no canvas data.
export const legacyTemplate = template(TEMPLATE_IDS.legacy, 'Changed-page alert', [
  step('fetch', 'tool_call', 'Fetch the pricing page', { toolName: 'web_fetch', url: 'https://example.com/pricing' }),
  step('changed', 'tool_call', 'Compare with last time', { key: 'pricing', toolName: 'change_detect', value: '{{steps.fetch.output.result}}' }),
  step('tell', 'agent_task', 'Tell the team', { agentId: SCOUT, channelId: PLATFORM, prompt: 'The pricing page changed. Say what changed.' }),
], [
  { config: {}, id: 'hourly', name: 'Interval trigger', sourceId: 'interval', targetNodeIds: ['fetch'], title: 'Interval trigger', type: 'interval' },
])

export const templates: Record<string, WorkflowTemplateRecord> = {
  [TEMPLATE_IDS.legacy]: legacyTemplate,
  [TEMPLATE_IDS.saved]: savedTemplate,
  [TEMPLATE_IDS.wide]: wideTemplate,
}

export const savedStepSamples: WorkflowStepSamplesRecord = {
  capturedAt: now,
  steps: {
    changed: { output: { changed: true, previous: 'v1.30.2' } },
    fetch: {
      output: {
        result: {
          items: [
            { title: 'v1.31.0', url: 'https://kubernetes.io/releases/#v1-31' },
            { title: 'v1.30.2', url: 'https://kubernetes.io/releases/#v1-30' },
          ],
          status: 200,
        },
      },
    },
    pick: { output: 'v1.31.0' },
  },
  templateVersion: 3,
  workflowInstallationId: '65000000-0000-4000-8000-000000000001',
  workflowRunId: '66000000-0000-4000-8000-000000000001',
}
