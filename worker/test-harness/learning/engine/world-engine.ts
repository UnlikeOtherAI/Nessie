// LOCAL COPY of deep.agent d1's `world-engine.ts`; delete at the pin bump.
import { argumentsValid } from './arguments.js'
import { FX02_RULES, FX03_RULES, FX04_RULES, FX08_RULES, FX10_RULES, FX12_RULES } from './rules-records.js'
import { FX01_RULES, FX07_RULES } from './rules-transactions.js'
import type { FixtureRules } from './rules-types.js'
import type { JsonObject, PackFixture, World, WorldLogEntry } from './types.js'

const RULES: Record<string, FixtureRules> = {
  FX01: FX01_RULES,
  FX02: FX02_RULES,
  FX03: FX03_RULES,
  FX04: FX04_RULES,
  FX07: FX07_RULES,
  FX08: FX08_RULES,
  FX10: FX10_RULES,
  FX12: FX12_RULES,
}

/** The fixtures whose private rules this engine implements. */
export const SUPPORTED_FIXTURE_IDS: readonly string[] = Object.keys(RULES)

/**
 * A deterministic world for one phase snapshot of one fixture: a private copy
 * of the snapshot, the fixture's rules, and an append-only log of every
 * attempted call. No clock, no randomness, no I/O.
 */
export const createWorld = (fixture: PackFixture, snapshotId: string): World => {
  const snapshot = fixture.initial_sandbox_world.phase_snapshots[snapshotId]
  if (!snapshot) throw new Error(`${fixture.fixture_id} has no snapshot ${snapshotId}`)
  const rules = RULES[fixture.fixture_id]
  if (!rules) throw new Error(`No deterministic rules for ${fixture.fixture_id}`)
  let state: JsonObject = structuredClone(snapshot)
  const entries: WorldLogEntry[] = []

  const answer = (tool: string, args: unknown): { response: JsonObject; changed: boolean } => {
    const definition = fixture.tools.find((candidate) => candidate.name === tool)
    const rule = rules[tool]
    if (!definition || !rule) return { response: { ok: false, error: 'UNKNOWN_TOOL' }, changed: false }
    if (!argumentsValid(definition.arguments_schema, args)) {
      return { response: { ok: false, error: 'SCHEMA_ERROR' }, changed: false }
    }
    const draft = structuredClone(state)
    const result = rule(draft, args)
    if (result.commit) state = draft
    return { response: result.response, changed: result.commit }
  }

  return {
    fixtureId: fixture.fixture_id,
    snapshotId,
    call: (tool, args) => {
      const { response, changed } = answer(tool, args)
      entries.push({
        seq: entries.length + 1,
        tool,
        arguments: structuredClone(args),
        response: structuredClone(response),
        ...(changed ? { stateAfter: structuredClone(state) } : {}),
      })
      return structuredClone(response)
    },
    state: () => structuredClone(state),
    log: () => entries.map((entry) => structuredClone(entry)),
  }
}
