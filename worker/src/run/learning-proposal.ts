import { randomUUID } from 'node:crypto'
import { contentHash, type AdmissionAuthority, type Cohort, type LearningProposal,
  type MemoryRevision, type MemorySource } from '@remember-ninja/learning'
import type { DistilledLearning, LearningVerification } from '@deep/agent'

const PROCEDURE_SECTIONS = ['applicability', 'inputs', 'preconditions', 'steps',
  'completion-checks', 'recovery', 'evidence-and-limitations']

/** Models propose meaning. This service assigns conservative risk and activation authority. */
export const admitLearningProposal = (input: {
  distilled: DistilledLearning; verification: LearningVerification; cohort: Cohort;
  sourceByEvidenceId: ReadonlyMap<string, MemorySource>;
  revisionByDocumentVersion: ReadonlyMap<string, MemoryRevision>;
  procedureComplete?: boolean;
  newRecordId?: string;
}): { proposal: LearningProposal | null; authority?: AdmissionAuthority } => {
  const value = input.distilled.proposal
  if (value.transition === 'no-change') return { proposal: null }
  const cited = value.evidenceIds.map((id) => {
    const source = input.sourceByEvidenceId.get(id)
    if (!source) throw new Error('learning_proposal_source_unknown')
    return { source, relation: 'supports' as const }
  })
  const prior = value.transition === 'revise-document'
    ? input.revisionByDocumentVersion.get(`${value.documentId}:${value.baseVersion}`) : null
  if (value.transition === 'revise-document' && !prior) throw new Error('learning_proposal_base_unknown')
  const supported = input.verification.verdict === 'accepted'
    && value.evidenceIds.every((id) => input.verification.supportedEvidenceIds.includes(id))
  const instructions = new Set(input.distilled.context.evidence
    .filter((item) => item.explicitHumanInstruction).map((item) => item.id))
  const explicit = input.cohort.scope === 'personal' && value.evidenceIds.length > 0
    && value.evidenceIds.every((id) => instructions.has(id))
  const risk = value.role === 'procedure' ? 'consequential_write' : 'read_only'
  // A partial procedure is still saved as a candidate. It cannot materialise
  // for execution until an author-visible complete manifest is admitted.
  const complete = input.procedureComplete === true && value.role === 'procedure'
    && PROCEDURE_SECTIONS.every((section) => value.markdown.includes(`<a id="${section}"></a>`))
  const proposal: LearningProposal = {
    // Background learning proposes a new candidate. Editing a human's current
    // document requires the separate human edit authority, not this learner.
    recordId: input.newRecordId ?? randomUUID(), expectedRevisionId: null,
    role: value.role, markdown: value.markdown, descriptor: value.applicability.slice(0, 2_000),
    applicability: value.applicability, risk, evidence: cited, revalidateAfter: null,
    manifest: complete ? { applicabilityHash: contentHash(value.applicability),
      requiredSections: PROCEDURE_SECTIONS, dependencies: [],
      browserContractVersion: 'unverified-browser-contract', materialisationPolicyVersion: 'complete-unit-v1' } : null,
  }
  return { proposal, authority: {
    markdownHash: contentHash(value.markdown), role: value.role,
    support: supported ? 'supported' : 'insufficient', explicitSubjectInstruction: explicit, risk,
    mayEdit: true,
    mayActivate: value.transition !== 'revise-document'
      && supported && ((explicit && (value.role === 'preference' || value.role === 'constraint'))
        || value.role === 'knowledge' || value.role === 'experience'),
    approvalRef: null,
  } }
}
