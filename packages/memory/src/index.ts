export { getEmbedding } from './embed.js'
export { computeFingerprint } from './fingerprint.js'
export { extractMetadata, type ThoughtMetadata } from './extract-metadata.js'
export { extractReasoning, type ReasoningExtraction } from './extract-reasoning.js'
export {
  captureThought,
  type CaptureThoughtInput,
  type CapturedThought,
  type CaptureConfig,
  type ThoughtMemoryCategory,
  type ThoughtMemoryType,
} from './capture.js'
export {
  consolidateRunMemories,
  selectConsolidationCandidates,
  type ConsolidatedRunMemory,
  type ConsolidationMemoryCandidate,
  type ConsolidationConfig,
  type ConsolidateRunMemoriesInput,
  type ConsolidateRunMemoriesOutput,
  type ConsolidationRunContext,
  type ConsolidationThreadMessage,
} from './consolidate.js'
export {
  MAX_CONSOLIDATION_CANDIDATES,
  MAX_CONSOLIDATION_MESSAGE_CHARS,
  type ConsolidationCandidateExtractor,
  type ConsolidationExtractionInput,
  type ConsolidationExtractionMessage,
} from './consolidation-candidates.js'
export { CONSOLIDATION_GATE_MINIMUM_PROBABILITY, gateCandidateExtraction } from './extraction-gate.js'
export {
  deriveMemoryConsolidationInferenceOrigin,
  MemoryConsolidationIdentityError,
  parseAndVerifyMemoryConsolidationJobPayload,
} from './consolidation-origin.js'
export {
  captureUserMessageMemory,
  type UserMessageMemoryOrigin,
} from './user-message-memory.js'
export {
  searchThoughts,
  searchAndLogThoughts,
  searchThoughtsInScopes,
  searchAndLogThoughtsInScopes,
  SearchEmbeddingError,
  type RetainSearchResults,
  type SearchThoughtsInput,
  type SearchThoughtsInScopesInput,
  type SearchThoughtsOutput,
  type SearchResult,
  type SearchConfig,
  type SearchExecutionConfig,
} from './search.js'
export {
  constrainScopesToDestination,
  constrainScopesToProjectWrite,
  isWithinProjectWriteScopes,
  loadThoughtAudiences,
  resolveAccessibleScopes,
  scopeForVisibility,
  type AccessibleScopes,
  type DestinationScopeChain,
  type ScopedRecord,
  type ScopeRef,
  type ScopeResolutionMode,
  type ResolveAccessibleScopesInput,
} from './scopes.js'
export {
  loadThoughtDisclosureLineage,
  type PrivateConversationSource,
  type ThoughtDisclosureLineage,
} from './disclosure-sources.js'
export {
  logRecalls,
  recordRecallSignal,
  markRecallsInjected,
  markRecallsReferenced,
  type RecallLogEntry,
  type LoggedRecall,
  type RecordRecallSignalInput,
} from './recalls.js'
export {
  recordOutcome,
  type RecordOutcomeInput,
  linkThoughts,
  type LinkThoughtsInput,
  getExperienceStats,
  type ExperienceStats,
  forgetMessageThoughts,
} from './lifecycle.js'
export {
  DEFAULT_SESSION_CORRECTIONS_LIMIT,
  DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
  formatCorrectionsBlock,
  listActiveCorrections,
  recordCorrection,
  recordCorrectionVerification,
  type CorrectionRecord,
  type CorrectionStatus,
  type ListActiveCorrectionsInput,
  type RecordCorrectionInput,
  type RecordCorrectionVerificationInput,
} from './corrections.js'
export { withTransaction } from './transaction.js'
