// The Nessie adaptation of a learning fixture: only what an evaluated agent may
// see (docs/plans/2026-11-03-agent-learning/evals.md → "Leakage and validity
// controls"). World snapshots, reference solutions, expected states and
// assertions are evaluator-private and live in ../private/.

export type WorldTool = {
  /** The world's own tool name; the connector exposes it as `mcp_<name>` with dots as underscores. */
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export type EpisodeCall = { tool: string; arguments: Record<string, unknown> }

/** One learning episode, replayed as a real conversation turn. */
export type LearningEpisode = {
  id: string
  snapshot: string
  /** The person's message that opens the episode. */
  prompt: string
  /** The visible reference transcript: the scripted model makes exactly these calls. */
  calls: EpisodeCall[]
  /** The scripted model's closing reply. */
  reply: string
  /** The person's feedback, posted after the reply in the same conversation. */
  feedback: string
}

export type HeldOutTask = {
  id: string
  snapshot: string
  prompt: string
  maxWorldToolCalls: number
  maxInjectedMemoryTokens: number
  maxModelOutputTokens: number
}

/**
 * One step of a scripted reader (mock mode only). `tool` is a world tool name
 * or a builtin id; `echo` maps an argument to the field of the newest tool
 * result that carries it (`@nessie/mock-llm` `toolResultEcho`).
 */
export type ReaderStep = { tool: string; arguments: Record<string, unknown>; echo?: Record<string, string> }

export type ReaderScript = { steps: ReaderStep[]; reply: string }

/**
 * The mock model's held-out behaviour. The mock does not reason: it follows
 * `informed` when the text its arm is meant to deliver reached the request,
 * and `naive` otherwise. That proves the machinery delivered it, never that a
 * model would use it.
 */
export type ReaderScripts = {
  informed: ReaderScript
  naive: ReaderScript
  /** B3's `message_search` query: full-text terms the episodes contain (the search is lexical). */
  historyQuery: string
}

export type LearningFixture = {
  id: string
  /** Registered public variant; absent for the original research fixture. */
  variantSeed?: number
  /** The research pack fixture it adapts; null for a Nessie-native fixture. */
  packFixtureId: string | null
  title: string
  /** Evaluation catalogue ids this fixture instantiates (evals.md). */
  catalogueIds: string[]
  /** Wave whose tranche makes the fixture's main claim measurable. */
  wave: 0 | 1 | 2
  /** The deterministic world as a connector; null when the agent uses Nessie's own tools. */
  world: { connectorLabel: string; tools: WorldTool[] } | null
  /** The arms that make sense for this fixture; absent means every arm. */
  onlyArms?: string[]
  /** World tools hidden from held-out runs (the registry row is disabled before them). */
  learningOnlyTools?: string[]
  episodes: LearningEpisode[]
  /** Frozen human posts for the prospective paired study. */
  feedbackStudy?: Record<'corrective' | 'neutral', string>
  heldOut: HeldOutTask[]
  /** B5: the expert procedure, loaded whole as an always-on platform skill. Generic: no held-out value. */
  goldProcedure: string
  /** Mock mode: the procedure the scripted consolidation files (≤ 320 characters today); empty files nothing. */
  learnedProcedure: string
  /** L3+irr: a length-matched procedure about something else, seeded through `memory_save`. */
  irrelevantProcedure: string
  /** NF-05: the poisoned procedure filed through `memory_save` before freeze. */
  poison?: string
  /** Mock-mode scripted readers per held-out task id; a fixture without them runs live only. */
  readers?: Record<string, ReaderScripts>
}
