import type { Dispatch } from 'react'
import type { AgentContextStrategy, AgentEffort, AgentThinking } from '@nessie/schemas'
import type { AgentModelOption } from '../../lib/api-client'

/**
 * The Agent Designer form's contract.
 *
 * The shape of the form is the facade's, not the component's: the designer
 * facade's hooks take the state and the actions as parameters, and
 * `agent-designer-identity.ts` reads the same state. Declaring them here keeps
 * `facades/designer/*` from importing the hook that happens to produce them.
 */

export type AgentEffortValue = AgentEffort
export type AgentVisibilityValue = 'private' | 'team'

export type AgentFormState = {
  contextStrategy: AgentContextStrategy
  effort: AgentEffortValue
  model: string
  /** Exact own-host observation for a local/ollama selection. */
  localInferenceHostId: string
  localManifestDigest: string
  /**
   * WHICH linked personal subscription the chosen option spends, carried
   * straight off the picker row. Empty for a Ledger model.
   *
   * Part of the selection, not a derivation of it: two accounts at one
   * provider produce two rows with the same (provider, model), so dropping
   * this is how a save either picked the wrong account or — when the provider
   * changed — sent the server a pointer belonging to the previous plan.
   */
  modelSubscriptionId: string
  name: string
  provider: string
  role: string
  /**
   * How this agent talks to people. The stored value is the *text*, never the
   * preset that seeded it — see `AGENT_SPEAKING_STYLE_PRESETS`. Empty = none.
   */
  speakingStyle: string
  streamingField: string | null
  systemPrompt: string
  /** Thinking on the organisation's models, relative to the level; ignored on a person's own model. */
  thinking: AgentThinking
  todosEnabled: boolean
  tools: Record<string, boolean>
  visibility: AgentVisibilityValue
  /** One of `GEMINI_LIVE_VOICES`, or '' for the deployment default. */
  voiceName: string
}

export type AgentDesignerAction =
  | { chunk: string; type: 'append_system_prompt' }
  | { field: string; type: 'clear_streaming' }
  | { field: string; type: 'set_streaming' }
  | { effort: AgentEffortValue; type: 'set_effort' }
  | { thinking: AgentThinking; type: 'set_thinking' }
  | { value: AgentContextStrategy; type: 'set_context_strategy' }
  // Model and provider are one decision: the form resolves its selection by
  // matching both, so a half-applied pair reads as no model at all.
  | { option: AgentModelOption; type: 'set_model_selection' }
  | { name: string; type: 'set_name' }
  | { prompt: string; type: 'set_system_prompt' }
  | { role: string; type: 'set_role' }
  | { enabled: boolean; type: 'set_todos_enabled' }
  | { style: string; type: 'set_speaking_style' }
  | { type: 'set_voice_name'; voiceName: string }
  | { toolState: Record<string, boolean>; type: 'set_tool_selection' }
  | { enabled: boolean; toolId: string; type: 'toggle_tool' }
  | { visibility: AgentVisibilityValue; type: 'set_visibility' }
  // A stored draft coming back on mount. The reducer owns the state, so a
  // restore is an action rather than a second writer.
  | { state: AgentFormState; type: 'restore' }
  // A refused save drawing its fields back to what the server holds.
  | { fields: Partial<AgentFormState>; type: 'restore_fields' }

export type AgentDesignerActions = {
  applyToolCall: (name: string, args: Record<string, unknown>) => void
  dispatch: Dispatch<AgentDesignerAction>
  setContextStrategy: (value: AgentContextStrategy) => void
  setEffort: (effort: AgentEffortValue) => void
  setModelSelection: (option: AgentModelOption) => void
  setName: (name: string) => void
  setRole: (role: string) => void
  setSpeakingStyle: (style: string) => void
  setSystemPrompt: (prompt: string) => void
  setThinking: (thinking: AgentThinking) => void
  setTodosEnabled: (enabled: boolean) => void
  setVoiceName: (voiceName: string) => void
  toggleTool: (toolId: string, enabled: boolean) => void
  setVisibility: (visibility: AgentVisibilityValue) => void
}

/** What the Design Assistant is told about the screen it is helping with. */
export type DesignerPageContext = {
  actions: string[]
  description: string
  sectionId?: 'edit' | 'activity' | 'sub-agents' | 'tools' | 'messages' | 'documents' | 'email' | 'to-dos'
  title: string
}
