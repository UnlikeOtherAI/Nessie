import type { AgentConfigForm } from '../../src/components/features/agents/page/useAgentConfigForm.js'
import type { AgentDesignerActions, AgentFormState } from '../../src/facades/designer/types.js'
import type { AgentRecord } from '../../src/lib/api-client.js'

/**
 * A stand-in for `useAgentConfigForm` in a server-rendered field test: the
 * real field components read only its state, actions and model facts, and a
 * test that only renders them has no reason to reach the API.
 */
const noop = () => undefined

export const configFixtureAgent: AgentRecord = {
  channelIds: [],
  createdAt: '2026-09-16T09:00:00.000Z',
  id: '25f5088f-e442-4d74-8786-774d08d432ed',
  lastActivityAt: '2026-09-16T09:00:00.000Z',
  name: 'Checklist agent',
  role: 'assistant',
  status: 'idle',
  todosEnabled: false,
  updatedAt: '2026-09-16T09:00:00.000Z',
}

export const designerActions: AgentDesignerActions = {
  applyToolCall: noop,
  dispatch: noop,
  setEffort: noop,
  setModelSelection: noop,
  setName: noop,
  setRole: noop,
  setSpeakingStyle: noop,
  setSystemPrompt: noop,
  setThinking: noop,
  setTodosEnabled: noop,
  setVisibility: noop,
  setVoiceName: noop,
  toggleTool: noop,
}

export const designerState = (overrides: Partial<AgentFormState> = {}): AgentFormState => ({
  effort: 'medium',
  localInferenceHostId: '',
  localManifestDigest: '',
  model: '',
  modelSubscriptionId: '',
  name: 'Checklist agent',
  provider: '',
  role: 'assistant',
  speakingStyle: '',
  streamingField: null,
  systemPrompt: 'You check lists.',
  thinking: 'standard',
  todosEnabled: false,
  tools: {},
  visibility: 'team',
  voiceName: '',
  ...overrides,
})

const fieldEdits = {
  commitName: noop,
  commitRole: noop,
  commitText: noop,
  contextStrategy: noop,
  effort: noop,
  model: noop,
  name: noop,
  role: noop,
  speakingStyle: noop,
  systemPrompt: noop,
  thinking: noop,
  voiceName: noop,
}

export const fakeAgentConfigForm = (
  overrides: { isEdit?: boolean; state?: Partial<AgentFormState> } = {},
): AgentConfigForm => ({
  actions: designerActions,
  assistantActions: designerActions,
  avatarAttachmentId: undefined,
  blocker: null,
  create: async () => null,
  edit: fieldEdits,
  isCreating: false,
  isEdit: overrides.isEdit ?? true,
  modelOnly: false,
  modelOptions: [],
  modelOptionsError: undefined,
  modelsLoading: false,
  onModelSelect: noop,
  proposal: { apply: noop, discard: noop, fields: [] },
  saveError: null,
  saveStatus: { error: null, onRetry: noop, state: 'idle' },
  selectedModel: null,
  setAvatarAttachmentId: noop,
  state: designerState(overrides.state),
  teamAgent: designerState(overrides.state).visibility === 'team',
  toolCatalog: { groups: [], isError: false, isLoading: false, options: [] },
} as unknown as AgentConfigForm)
