// LOCAL COPY of deep.agent's learning-evaluation engine (tranche d1), written
// to d1's published interface before d1 landed. Delete this directory when
// Nessie's `@deep/agent` pin includes `learning-eval` and import these names
// from `@deep/agent` instead; do not grow it in parallel with d1.
export { evaluateAssertion, evaluateAssertions, parseStructuredAnswer, readPath } from './assertion-interpreter.js'
export { parsePackFixture, PackFixtureSchema } from './fixture-schema.js'
export { createWorld, SUPPORTED_FIXTURE_IDS } from './world-engine.js'
export type {
  AssertionContext,
  AssertionResult,
  AssertionStatus,
  JsonObject,
  PackAssertion,
  PackCall,
  PackEpisode,
  PackFixture,
  PackHeldOutTask,
  PackTool,
  World,
  WorldLogEntry,
} from './types.js'
