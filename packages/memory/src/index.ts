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
export { withTransaction } from './transaction.js'
export { createRememberLearningClient,
  type RememberClientDependencies, type RememberRequestContext } from './remember-client.js'
export { RememberAuthorityError, rememberActorIdentity, rememberAttribution,
  requireRememberLiveAuthority } from './remember-identity.js'
export { authorizeRememberSources } from './remember-source-authority.js'
export { mayWriteLegacyLearning, guardLegacyLearningWrite, LegacyLearningWriteBlocked,
  type LegacyLearningScope } from './learning-legacy-write.js'
export { loadRememberSource, rememberMessageRevision, rememberToolRevision, rememberEventRevision,
  sourceFitsRememberAudience, type RememberSourceContent,
  type ExternalRememberSourceLoader } from './remember-sources.js'
export { resolveLearningCohort, selectLearningCohortConfiguration, type LearningCohortResolution } from './learning-cohort.js'
export { appendLearningEvidence, captureLearningEvidence, learningEvidenceManifest, LEARNING_REVIEW_TOPIC,
  type LearningEvidenceCapture, type LearningReviewQueuePayload } from './learning-evidence.js'

export { learningEvaluationSourceLoader, evaluationOwnerHash } from './learning-verification-proof.js'
export { renderLearningMaterialisations, materialisedLearningUnits,
  LEARNING_GUIDANCE_MARKER } from './learning-materialisation.js'
export { FIXTURE_BROWSER_CONTRACT, FIXTURE_APPLICABILITY, FIXTURE_POLICY, FIXTURE_CHECKER } from './learning-evaluation-contract.js'
