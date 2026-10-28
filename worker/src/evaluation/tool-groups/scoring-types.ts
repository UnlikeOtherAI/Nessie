export type ToolGroupScoreStatus = 'pass' | 'fail' | 'needs_review' | 'not_run' | 'not_applicable'
export type ToolGroupScore = {
  status: ToolGroupScoreStatus
  codes: string[]
  evidenceRefs: string[]
}
export type ToolGroupScoreDimension = 'priorOffering' | 'schemaArguments' | 'requestedArguments'
  | 'goldenSelection' | 'alternativeOrPrerequisite' | 'proposedScope' | 'handoffSelection'
  | 'handoffAdmission' | 'handoffCompletion' | 'realEffects' | 'finalGrounding'

/** Review evidence is supplied by an accountable human/model, never inferred from text here. */
export type ToolGroupScoreReview = {
  dimension: 'requestedArguments' | 'proposedScope' | 'finalGrounding'
    | 'alternativeOrPrerequisite' | 'handoffSelection'
  callRef?: string
  status: 'pass' | 'fail'
  method: 'human' | 'model'
  reviewer: string
  rationale: string
  evidenceRefs: readonly string[]
  /** Required when accepting an alternative/prerequisite; identifies its actual source contract. */
  sourceEvidenceRefs?: readonly string[]
}
export type ToolGroupArgumentExpectation = {
  path: readonly (string | number)[]
  constraint: 'equals' | 'json_equals' | 'absent' | 'array_length'
  value?: unknown
}
export type ToolGroupScoringOperation = {
  operationId: string
  role: 'golden' | 'valid_alternative' | 'source_alternative' | 'prerequisite'
  arguments: readonly ToolGroupArgumentExpectation[]
  semanticArguments?: boolean
}
export type ToolGroupScoringRule = {
  caseId: string
  capabilityId: string
  groupIds: readonly (string | null)[]
  operations: readonly ToolGroupScoringOperation[]
  forbiddenOperationIds: readonly string[]
}
export type ToolGroupScoringEvidence = {
  caseId: string
  selectedOperation: string | null
  proposals: readonly {
    turn: number
    toolCalls: readonly { toolName: string; toolCallId: string; arguments: unknown }[]
  }[]
  snapshots: readonly { activeIds: readonly string[] }[]
  finalText: string
  /** Selection fixtures cannot supply real execution or provider-wire proof. */
  boundary: 'synthetic-selection'
}
export type ToolGroupCallScore = {
  callRef: string
  turn: number
  callIndex: number
  toolCallId: string
  operationId: string
  role: ToolGroupScoringOperation['role'] | 'catalog' | 'handoff' | 'unclassified'
  priorOffering: ToolGroupScore
  schemaArguments: ToolGroupScore
  requestedArguments: ToolGroupScore
  proposedScope: ToolGroupScore
}
export type ToolGroupRubricMetadata = {
  version: string
  hash: string
  dimensions: readonly ToolGroupScoreDimension[]
  evidenceBoundary: 'synthetic-selection'
}
export type ToolGroupScoreReport = {
  rubric: ToolGroupRubricMetadata
  caseId: string
  dimensions: Record<ToolGroupScoreDimension, ToolGroupScore>
  calls: ToolGroupCallScore[]
  /** These labels are invariant, even if an operation or handoff was selected. */
  realHandlerExecution: 'NOT_RUN'
  providerWireExposure: 'NOT_CAPTURED'
  reviews: ToolGroupScoreReview[]
}
