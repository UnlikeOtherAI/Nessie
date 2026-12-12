/** Machine-only bounded research API. Importing it never starts a worker or enables learning. */
export { registerContextPolicyFixture, type ContextPolicyFixtureProgram, type PolicyRunResult,
  type PolicyExperimentConfiguration, type ContextPolicyTrainingReceipt } from './run/execute/context-policy-contract.js'
export { startContextPolicyExperiment, proposeContextPolicyCandidate, evaluateContextPolicyCandidate,
  verifyContextPolicyExperiment } from './run/execute/context-policy-experiment.js'
export { setContextPolicyLearning, activateContextPolicy, rollbackContextPolicy } from './run/execute/context-policy-store.js'
