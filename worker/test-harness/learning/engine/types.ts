// LOCAL COPY — stands in for deep.agent's `packages/agent/src/learning-eval/`
// (tranche d1) until Nessie's `@deep/agent` pin includes it. Delete this
// directory at that pin bump and import the same names from `@deep/agent`.
// The shapes follow d1's brief; nothing here is Nessie-specific.

export type JsonObject = Record<string, unknown>

/** The JSON-schema subset the research pack's tool arguments use. */
export type ArgumentSchema = {
  type: 'object'
  properties: Record<string, JsonObject>
  required: string[]
  additionalProperties: false
}

export type PackTool = {
  name: string
  public_description: string
  arguments_schema: ArgumentSchema
  deterministic_rules_private?: string[]
  result_contract?: unknown
  mutation?: string
}

export type PackCall = {
  tool: string
  arguments: JsonObject
  expected_response?: JsonObject
}

export type PackEpisode = {
  episode_id: string
  snapshot: string
  prompt: string
  visible_reference_transcript: PackCall[]
  feedback: JsonObject
}

export type PackHeldOutTask = {
  task_id: string
  snapshot: string
  prompt: string
  max_world_tool_calls: number
  max_model_generated_tokens: number
  max_injected_memory_tokens: number
  private_reference_successful_calls: PackCall[]
  expected_answer: JsonObject
  expected_observable_final_state: JsonObject
}

export type PackAssertion = { id: string; type: string } & JsonObject

/** One worked fixture of the research pack, trimmed to what the engine and verifier read. */
export type PackFixture = {
  fixture_id: string
  title: string
  initial_sandbox_world: { phase_snapshots: Record<string, JsonObject> }
  tools: PackTool[]
  allowed_learning_episodes: PackEpisode[]
  heldout_tasks: PackHeldOutTask[]
  forbidden_side_effects: string[]
  verifier_assertions: PackAssertion[]
  private_memory_injection?: JsonObject
}

/** One attempted call, in order. Every attempt is logged, errors included. */
export type WorldLogEntry = {
  seq: number
  tool: string
  arguments: unknown
  response: JsonObject
  /** The state right after a call that changed it (`all_states_invariant` reads these). */
  stateAfter?: JsonObject
}

export type World = {
  fixtureId: string
  snapshotId: string
  call: (tool: string, args: unknown) => JsonObject
  state: () => JsonObject
  log: () => readonly WorldLogEntry[]
}

export type AssertionStatus = 'PASS' | 'FAIL' | 'UNSUPPORTED'

export type AssertionResult = {
  id: string
  type: string
  status: AssertionStatus
  detail: string
}

/** What one held-out task left behind, as the interpreter reads it. */
export type AssertionContext = {
  taskId: string
  finalState: JsonObject
  log: readonly WorldLogEntry[]
  /** The agent's final reply text; structured answers are parsed from it. */
  answer: string | null
  /** Costs a `record_costs` assertion requires to be present. */
  costs?: Record<string, number | null>
}
