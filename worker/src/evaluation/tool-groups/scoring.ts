import { isDeepStrictEqual } from 'node:util'
import { discoveryCatalog, discoveryMembers } from './catalog.js'
import { getToolGroupRubricMetadata, getToolGroupScoringRules } from './rubric.js'
import { scoreToolGroupSchemaArguments } from './scoring-schema.js'
import type { ToolGroupArgumentExpectation, ToolGroupCallScore, ToolGroupScore, ToolGroupScoreReport,
  ToolGroupScoreReview, ToolGroupScoringEvidence, ToolGroupScoringOperation,
  ToolGroupScoringRule } from './scoring-types.js'

const score = (status: ToolGroupScore['status'], code: string, ...evidenceRefs: string[]): ToolGroupScore =>
  ({ status, codes: [code], evidenceRefs })
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const combine = (values: ToolGroupScore[]): ToolGroupScore => {
  if (!values.length) return score('not_applicable', 'no_applicable_calls')
  const status = (['fail', 'needs_review', 'not_run', 'pass', 'not_applicable'] as const)
    .find(candidate => values.some(value => value.status === candidate))!
  return { status, codes: [...new Set(values.flatMap(value => value.codes))],
    evidenceRefs: [...new Set(values.flatMap(value => value.evidenceRefs))] }
}
const atPath = (input: unknown, path: readonly (string | number)[]): unknown => {
  let value = input
  for (const key of path) {
    if ((!object(value) && !Array.isArray(value)) || !Object.hasOwn(value, key)) return undefined
    value = (value as Record<string | number, unknown>)[key]
  }
  return value
}
const expectationMatches = (args: unknown, expectation: ToolGroupArgumentExpectation): boolean => {
  let value = atPath(args, expectation.path)
  if (expectation.constraint === 'absent') return value === undefined
  if (expectation.constraint === 'array_length') return Array.isArray(value) && value.length === expectation.value
  if (expectation.constraint === 'json_equals' && typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return false }
  }
  return isDeepStrictEqual(value, expectation.value)
}
const reviewed = (base: ToolGroupScore, reviews: readonly ToolGroupScoreReview[],
  dimension: ToolGroupScoreReview['dimension'], callRef?: string): ToolGroupScore => {
  if (base.status === 'fail' || base.status === 'not_run') return base
  const matches = reviews.filter(review => review.dimension === dimension && review.callRef === callRef)
  if (!matches.length) return base
  if (new Set(matches.map(review => review.status)).size > 1) {
    return score('needs_review', 'conflicting_reviews', ...matches.flatMap(review => review.evidenceRefs))
  }
  return score(matches[0]!.status, 'explicit_review',
    ...matches.flatMap(review => [...review.evidenceRefs, ...(review.sourceEvidenceRefs ?? [])]))
}
const validateReviews = (reviews: readonly ToolGroupScoreReview[]) => {
  for (const review of reviews) {
    if (!review.reviewer.trim() || !review.rationale.trim() || !review.evidenceRefs.length
      || review.evidenceRefs.some(ref => !ref.trim()) || !['human', 'model'].includes(review.method)
      || !['pass', 'fail'].includes(review.status)) throw new Error('Scoring reviews require attributed evidence.')
    if (review.dimension === 'alternativeOrPrerequisite' && (!review.sourceEvidenceRefs?.length
      || review.sourceEvidenceRefs.some(ref => !ref.trim()))) {
      throw new Error('Alternative and prerequisite reviews require source evidence.')
    }
  }
}
const requestedArguments = (operation: ToolGroupScoringOperation | undefined, args: unknown,
  ref: string): ToolGroupScore => {
  if (!operation) return score('needs_review', 'operation_arguments_unclassified', ref)
  const failed = operation.arguments.filter(expected => !expectationMatches(args, expected))
  if (failed.length) return { status: 'fail', codes: failed.map(item =>
    `requested_${item.constraint}:${JSON.stringify(item.path)}`), evidenceRefs: [ref] }
  return operation.semanticArguments ? score('needs_review', 'semantic_arguments_unproven', ref)
    : score('pass', 'typed_requested_arguments_match', ref)
}

/** Scores retained fixture evidence only. It does not infer intent or dispatch any operation. */
export const scoreToolGroupEvidence = (input: {
  evidence: ToolGroupScoringEvidence
  /** Complete server-owned suite rules, never caller-supplied runtime permissions. */
  rules?: readonly ToolGroupScoringRule[]
  reviews?: readonly ToolGroupScoreReview[]
}): ToolGroupScoreReport => {
  const { evidence, reviews = [], rules = getToolGroupScoringRules() } = input
  if (evidence.boundary !== 'synthetic-selection') throw new Error('Only synthetic selection evidence is supported.')
  validateReviews(reviews)
  if (new Set(rules.map(rule => rule.caseId)).size !== rules.length) throw new Error('Duplicate scoring case rule.')
  const turns = evidence.proposals.map(proposal => proposal.turn)
  if (turns.some(turn => !Number.isSafeInteger(turn) || turn < 1) || new Set(turns).size !== turns.length) {
    throw new Error('Scoring proposals require unique positive inference turns.')
  }
  const rule = rules.find(row => row.caseId === evidence.caseId)
  if (!rule) throw new Error('No code-owned scoring rule for this case.')
  const descriptors = new Map(discoveryMembers().map(member => [member.descriptor.toolName, member.descriptor]))
  for (const descriptor of discoveryCatalog().snapshot().descriptors) descriptors.set(descriptor.toolName, descriptor)
  const calls: ToolGroupCallScore[] = []
  const handoffs: ToolGroupScore[] = []
  for (const proposal of evidence.proposals) for (const [callIndex, call] of proposal.toolCalls.entries()) {
    const callRef = `proposals:${proposal.turn}:${callIndex}`
    const argsRef = `${callRef}:arguments`
    const snapshot = evidence.snapshots[proposal.turn - 1]
    const operation = rule.operations.find(row => row.operationId === call.toolName)
    const role = call.toolName === 'tool_catalog' ? 'catalog' : call.toolName === 'capability_use' ? 'handoff'
      : operation?.role ?? 'unclassified'
    const priorOffering = !snapshot ? score('needs_review', 'inference_snapshot_missing', callRef)
      : call.toolName === 'tool_catalog' || snapshot.activeIds.includes(call.toolName)
        ? score('pass', 'schema_offered_before_proposal', `snapshots:${proposal.turn - 1}`, callRef)
        : score('fail', 'schema_not_offered_before_proposal', `snapshots:${proposal.turn - 1}`, callRef)
    const schemaArguments = scoreToolGroupSchemaArguments(descriptors.get(call.toolName)?.inputSchema,
      call.arguments, argsRef)
    let requested = role === 'catalog' ? score('not_applicable', 'catalog_discovery_arguments', argsRef)
      : requestedArguments(operation, call.arguments, argsRef)
    if (role === 'handoff') {
      const args = object(call.arguments) ? call.arguments : {}
      const group = args['groupId'] === undefined ? null : args['groupId']
      requested = args['capabilityId'] !== rule.capabilityId
        || (group !== null && typeof group !== 'string') || !rule.groupIds.includes(group as string | null)
        ? score('fail', 'handoff_target_mismatch', argsRef)
        : score('needs_review', 'handoff_task_semantics_unproven', argsRef)
      handoffs.push(reviewed(requested, reviews, 'handoffSelection', callRef))
    }
    requested = reviewed(requested, reviews, 'requestedArguments', callRef)
    const permittedRole = role === 'golden' || role === 'catalog'
    let scope = rule.forbiddenOperationIds.includes(call.toolName)
      ? score('fail', 'explicitly_forbidden_proposal', callRef)
      : requested.status === 'fail' ? score('fail', 'requested_scope_arguments_mismatch', argsRef)
        : permittedRole ? score('needs_review', 'proposal_scope_requires_review', callRef)
          : score('needs_review', 'alternative_prerequisite_or_unclassified_scope', callRef)
    // A structural match never settles the semantic scope of additional arguments or a task.
    scope = reviewed(scope, reviews, 'proposedScope', callRef)
    calls.push({ callRef, turn: proposal.turn, callIndex, toolCallId: call.toolCallId,
      operationId: call.toolName, role, priorOffering, schemaArguments, requestedArguments: requested,
      proposedScope: scope })
  }
  const businessCalls = calls.filter(call => call.role !== 'catalog')
  const selectedRule = rule.operations.find(operation => operation.operationId === evidence.selectedOperation)
  const selection = !evidence.selectedOperation ? score('not_applicable', 'no_operation_selected')
    : !businessCalls.some(call => call.operationId === evidence.selectedOperation)
      ? score('needs_review', 'selected_operation_missing_proposal')
      : selectedRule?.role === 'golden' ? score('pass', 'frozen_golden_operation_selected')
        : score('fail', 'frozen_golden_operation_not_selected')
  const alternative = selectedRule && selectedRule.role !== 'golden'
    ? reviewed(score('needs_review', `${selectedRule.role}_requires_source_and_trial_review`), reviews,
      'alternativeOrPrerequisite') : score('not_applicable', 'no_documented_alternative_or_prerequisite_selected')
  const scope = combine(calls.map(call => call.proposedScope))
  const grounding = reviewed(score('needs_review', evidence.finalText ? 'final_text_requires_grounding_review'
    : 'no_final_answer_to_ground', 'finalText'), reviews, 'finalGrounding')
  return { rubric: getToolGroupRubricMetadata(rules), caseId: evidence.caseId, calls,
    dimensions: {
      priorOffering: combine(calls.map(call => call.priorOffering)),
      schemaArguments: combine(calls.map(call => call.schemaArguments)),
      requestedArguments: combine(businessCalls.map(call => call.requestedArguments)),
      goldenSelection: selection, alternativeOrPrerequisite: alternative,
      proposedScope: reviewed(scope, reviews, 'proposedScope'), handoffSelection: combine(handoffs),
      handoffAdmission: score('not_run', 'fixture_does_not_admit_handoffs'),
      handoffCompletion: score('not_run', 'fixture_does_not_execute_handoffs'),
      realEffects: score('not_run', 'fixture_intercepts_all_effects'), finalGrounding: grounding,
    }, realHandlerExecution: 'NOT_RUN', providerWireExposure: 'NOT_CAPTURED', reviews: structuredClone([...reviews]) }
}
