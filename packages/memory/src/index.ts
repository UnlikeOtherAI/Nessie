export { canonicalLearningMarkdown } from './learning-markdown.js'
export {
  CORRECTIONS_BLOCK_HEADER,
  CORRECTION_RULE_MAX_CHARS,
  CorrectionLimitError,
  correctionsFitInBlock,
  DEFAULT_SESSION_CORRECTIONS_LIMIT,
  DEFAULT_SESSION_CORRECTIONS_MAX_CHARS,
  formatCorrectionMemoryBlockText,
  formatCorrectionsBlock,
  formatCorrectionsBlockWithDelivered,
  latestEligibleCorrectionCreatedAt,
  listActiveCorrections,
  logCorrectionRecallsInjected,
  recordCorrection,
  recordCorrectionVerification,
  retireCorrection,
  type CorrectionRecord,
  type CorrectionScope,
  type CorrectionStatus,
  type ListActiveCorrectionsInput,
  type LogCorrectionRecallsInput,
  type RecordCorrectionInput,
  type RecordCorrectionVerificationInput,
  type RetireCorrectionInput,
} from './corrections.js'
export { sourceNames as consolidationSourceNames } from './consolidation-writes.js'
export { embedForCapture, getEmbedding } from './embed.js'
export { computeFingerprint } from './fingerprint.js'
export { extractMetadata, type ThoughtMetadata } from './extract-metadata.js'
export { extractReasoning, type ReasoningExtraction } from './extract-reasoning.js'
export {
  type ConsolidationProgress,
  type ObserveConsolidation,
} from './consolidation-progress.js'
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
  loadPracticeContext,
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
export {
  DUPLICATE_SIMILARITY,
  filingForKind,
  isWidenableKind,
  mentionsPrivateSource,
  privateSourceIdentifiers,
  SUPERSEDE_SIMILARITY,
  lockHeldMemory,
  supersedeMemory,
  teamShareableText,
} from './consolidation-filing.js'
export { loadHeldMemories, restateMemory, type StoredHeldMemory } from './held-memories.js'
export { auditSaveCheck, auditThought, recordAskedAgain } from './thought-audit.js'
export {
  checkMemorySave,
  MAX_HELD_COMPARED,
  SAVE_CHECK_MINIMUM_PROBABILITY,
  type HeldMemory,
  type SaveCheck,
  type SaveCheckEvaluator,
  type SaveVerdict,
} from './save-check.js'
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
export { createMemorySearchGenerator, type MemorySearchReader } from './search-generator.js'
export {
  constrainScopesToDestination,
  constrainScopesToProjectOnly,
  constrainScopesToProjectWrite,
  isWithinProjectOnlyScopes,
  isWithinProjectWriteScopes,
  resolveAccessibleScopes,
  scopeForVisibility,
  UNKNOWN_SOURCE_SCOPE_TYPE,
  thoughtIdsInTeam,
  type AccessibleScopes,
  type DestinationScopeChain,
  type ScopedRecord,
  type ScopeRef,
  type ScopeResolutionMode,
  type ResolveAccessibleScopesInput,
} from './scopes.js'
export {
  isOwnedOrphanMemoryLineage,
  loadThoughtDisclosureLineage,
  type PrivateConversationSource,
  type ThoughtDisclosureLineage,
} from './disclosure-sources.js'
export {
  logRecalls,
  lockRecallApply,
  recordRecallSignal,
  markRecallsInjected,
  markRecallsReferenced,
  markRecallApplied,
  recordRecallOutcome,
  recallLedgerDbOf,
  RECALL_OUTCOMES,
  RECALL_OUTCOME_SOURCES,
  type MarkRecallAppliedInput,
  type RecallLedgerDb,
  type RecallOutcome,
  type RecallOutcomeSource,
  type RecordRecallOutcomeInput,
  type RecordedRecallOutcome,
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
  forgetThoughtOfRecord,
} from './lifecycle.js'
export { withTransaction } from './transaction.js'
export * from './remember/index.js'
export { loadLearningCaptureEvidence } from './learning-evidence.js'
export { isLearnedRole, learningMetadataOf, learningManifest, validateLearningCandidate,
  type LearningMetadata, type LearningCaptureEvidence } from './learning-record.js'
export { applyLocalLearningEvent } from './learning-lifecycle.js'
export { mirrorRememberLearningState } from './learning-mirror.js'
export { lockPracticeMemory, tryLockPracticeMemory, retireMemoryDerivations } from './forget-derivations.js'
