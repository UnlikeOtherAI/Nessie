import { parseProcedureMarkdown, PROCEDURE_ANCHORS, TEMPLATE_ANCHORS,
  validateProcedureMarkdown, type LearnedDocumentRole } from '@remember-ninja/learning'
import type { MemoryConsolidationExtraction } from '@nessie/schemas'

import { rememberContentHash } from './remember/hash.js'

export type LearningCaptureEvidence = {
  runId: string
  tools: Array<{ id: string; name: string; succeeded: boolean | null }>
  existing: Array<{ id: string; kind: string; descriptor: string }>
}

export type LearningMetadata = {
  kind: LearnedDocumentRole
  state: 'candidate' | 'provisional' | 'active' | 'suspended' | 'stale' | 'rejected' | 'superseded' | 'tombstoned'
  descriptor: string
  applicability: string
  toolNames: string[]
  evidence: { runIds: string[]; toolCallIds: string[] }
  supersedes: string[]
  uncertainty: number
  provenance: 'observed' | 'explicitly-confirmed' | 'inferred'
  stateReason?: { code: string; note?: string | null } | null
  stateAt?: number
}

export const isLearnedRole = (kind: unknown): kind is LearnedDocumentRole =>
  kind === 'procedure' || kind === 'template' || kind === 'example'

export const learningMetadataOf = (metadata: unknown): LearningMetadata | null => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const value = (metadata as Record<string, unknown>)['learning']
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const item = value as Partial<LearningMetadata>
  const ids = (values: unknown): values is string[] => Array.isArray(values)
    && values.length <= 100 && values.every(id => typeof id === 'string' && id.length > 0 && id.length <= 512)
  return isLearnedRole(item.kind) && typeof item.descriptor === 'string'
    && typeof item.applicability === 'string' && Array.isArray(item.toolNames)
    && item.toolNames.every(name => typeof name === 'string')
    && !!item.evidence && ids(item.evidence.runIds) && ids(item.evidence.toolCallIds) && ids(item.supersedes)
    && typeof item.uncertainty === 'number' && Number.isFinite(item.uncertainty)
    && ['observed', 'explicitly-confirmed', 'inferred'].includes(item.provenance ?? '')
    && ['candidate', 'provisional', 'active', 'suspended', 'stale', 'rejected', 'superseded', 'tombstoned']
      .includes(item.state ?? '')
    ? item as LearningMetadata : null
}

/** Only identifiers from the evidence run can name tools in a new procedure. */
export const validateLearningCandidate = (
  candidate: MemoryConsolidationExtraction['candidates'][number], evidence?: LearningCaptureEvidence,
): LearningMetadata | null => {
  if (!isLearnedRole(candidate.kind)) return null
  if (!candidate.descriptor || !candidate.applicability || !candidate.procedure || !evidence) return null
  if (validateProcedureMarkdown(candidate.content, candidate.kind).length > 0) return null
  const observed = new Set(evidence.tools.map(tool => tool.name))
  const names = [...new Set(candidate.procedure.toolNames)]
  if ((candidate.kind === 'procedure' && names.length === 0) || names.some(name => !observed.has(name))) return null
  const steps = parseProcedureMarkdown(candidate.content).sections.find(section => section.anchor === 'steps')?.body ?? ''
  if (names.some(name => !steps.includes(name))) return null
  // Backticked call templates are structural tool identifiers, not intent matching.
  const calls = [...steps.matchAll(/`([A-Za-z_][\w.-]*)\s*(?:\{|\()/gu)].map(match => match[1]!)
  if (calls.some(name => !observed.has(name) || !names.includes(name))) return null
  const held = new Set(evidence.existing.map(item => item.id))
  if ((candidate.supersedes ?? []).some(id => !held.has(id))) return null
  return {
    kind: candidate.kind, state: 'candidate', descriptor: candidate.descriptor, applicability: candidate.applicability,
    toolNames: names, evidence: { runIds: [evidence.runId],
      toolCallIds: evidence.tools.filter(tool => names.includes(tool.name)).map(tool => tool.id) },
    supersedes: candidate.supersedes ?? [], uncertainty: candidate.uncertainty ?? 1,
    provenance: candidate.provenance ?? 'inferred',
  }
}

export const learningManifest = (learning: LearningMetadata) => ({
  applicabilityHash: rememberContentHash(learning.applicability),
  requiredSections: [...(learning.kind === 'procedure' ? PROCEDURE_ANCHORS : TEMPLATE_ANCHORS)],
  dependencies: [], browserContractVersion: 'nessie-tools-v1', materialisationPolicyVersion: 'nessie-learning-v1',
})
