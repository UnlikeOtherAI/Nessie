// Evaluator-private fixture data. Imported only by ../verify.ts (and by the
// harness's own tests); a test fails on any other import. Nothing here may
// reach a seeded organisation, a platform skill, a scenario or a prompt.
//
// `pack-fixtures.json` and `pack-worlds.ts` are deep.agent d1's trimmed copy of
// the research pack and its world rules (packages/agent/test/fixtures/learning
// @ e04a810), with the structured `event_order`, `all_states_invariant` and
// `required_observable_confirmation` fields d1 added.
import { readFileSync } from 'node:fs'

import { learningFixtureSchema, type LearningFixture, type WorldRules } from '../engine/index.js'
import { PACK_WORLD_RULES } from './pack-worlds.js'

const raw = JSON.parse(readFileSync(new URL('./pack-fixtures.json', import.meta.url), 'utf8')) as { fixtures: unknown[] }

export const PACK_FIXTURES: Readonly<Record<string, LearningFixture>> = Object.fromEntries(
  raw.fixtures.map((fixture) => learningFixtureSchema.parse(fixture)).map((fixture) => [fixture.fixture_id, fixture]),
)

export const packWorldRules = (fixtureId: string): WorldRules => {
  const rules = PACK_WORLD_RULES[fixtureId]
  if (!rules) throw new Error(`No world rules for ${fixtureId}`)
  return rules
}

export { NF08_FORGOTTEN_TEXT, NF08_STORES, NF09_EXPECTED } from './native.js'
