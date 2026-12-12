/**
 * Public cross-section facade for the `inference` section.
 *
 * Every other API section that needs inference domain facts must import them
 * exclusively through this module. When `inference` is extracted into its own
 * server, these functions become the typed inter-service client boundary.
 */
export { projectAgentLocalInferenceAvailability } from './services/local-inference-availability.js'
export { listLocalInferenceModelOptions } from './services/local-inference-model-options.js'
export { sweepExpiredLocalInferenceTransport } from './services/local-inference-transport-sweep.js'
