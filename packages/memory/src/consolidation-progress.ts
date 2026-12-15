/** Structural evidence from one consolidation attempt. These codes carry no message or provider text. */
export type ConsolidationProgress =
  | { stage: 'source'; code: 'checking' | 'reading' | 'personal_history' | 'withheld_conversation'
    | 'missing_run' | 'run_not_completed' | 'source_organization_mismatch' | 'source_agent_mismatch'
    | 'source_thread_mismatch' | 'source_channel_mismatch' | 'source_project_mismatch'
    | 'missing_memory_scope' | 'memory_source_forgotten' | 'citation_outside_input' }
  | { stage: 'extraction'; code: 'checking_source' | 'resolving_model' | 'no_utility_model' | 'no_source_messages'
    | 'started' | 'provider_call' | 'metering' | 'incomplete_response' | 'invalid_json' | 'invalid_schema' | 'complete';
    candidateCount?: number; learnedCandidateCount?: number; procedureCount?: number; knowledgeCount?: number }
  | { stage: 'admission'; code: 'checking' | 'candidate_refused' | 'documents_disabled' | 'complete';
    learnedCandidateCount?: number }
  | { stage: 'save'; code: 'started' | 'complete'; learnedWrites?: number; learnedSaved?: number }

export type ObserveConsolidation = (progress: ConsolidationProgress) => void
