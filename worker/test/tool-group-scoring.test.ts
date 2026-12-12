import assert from 'node:assert/strict'
import test from 'node:test'
import { getToolGroupRubricMetadata, getToolGroupScoringRules,
  TOOL_GROUP_RUBRIC_VERSION } from '../src/evaluation/tool-groups/rubric.js'
import { scoreToolGroupEvidence } from '../src/evaluation/tool-groups/scoring.js'
import { scoreToolGroupSchemaArguments } from '../src/evaluation/tool-groups/scoring-schema.js'
import type { ToolGroupScoreReview, ToolGroupScoringEvidence } from '../src/evaluation/tool-groups/scoring-types.js'
import { getToolGroupFixtureSetup } from '../src/evaluation/tool-groups/fixture-setup.js'

const call = (toolName: string, args: unknown = {}, toolCallId = `${toolName}-fixture`) =>
  ({ toolName, arguments: args, toolCallId })
const evidence = (caseId: string, operation: string, args: unknown): ToolGroupScoringEvidence => ({
  caseId, selectedOperation: operation, boundary: 'synthetic-selection', finalText: '',
  proposals: [{ turn: 1, toolCalls: [call(operation, args)] }], snapshots: [{ activeIds: [operation] }],
})
const review = (dimension: ToolGroupScoreReview['dimension'],
  extra: Partial<ToolGroupScoreReview> = {}): ToolGroupScoreReview => ({
  dimension, status: 'pass', method: 'human', reviewer: 'fixture-reviewer',
  rationale: 'Fixture evidence checked independently.', evidenceRefs: ['retained-trial:fixture'], ...extra,
})
const fixture = getToolGroupFixtureSetup().content

test('rubric identity is deterministic, independent and sensitive to complete suite rules', () => {
  const rules = getToolGroupScoringRules()
  const original = structuredClone(rules)
  const metadata = getToolGroupRubricMetadata(rules)
  assert.equal(metadata.version, TOOL_GROUP_RUBRIC_VERSION)
  assert.match(metadata.hash, /^[a-f0-9]{64}$/)
  assert.deepEqual(metadata, getToolGroupRubricMetadata())
  assert.ok(metadata.dimensions.includes('realEffects'))
  rules[0]!.operations[0]!.arguments = [{ path: ['fixtureId'], constraint: 'equals', value: 'changed' }]
  assert.notEqual(getToolGroupRubricMetadata(rules).hash, metadata.hash)
  assert.deepEqual(getToolGroupScoringRules(), original)
})

test('schema arguments validate nested typed values without coercion', () => {
  const schema = { type: 'object', additionalProperties: false, required: ['rows'], properties: {
    rows: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'object', required: ['count'],
      properties: { count: { type: 'integer', minimum: 1, maximum: 3 } }, additionalProperties: false } },
  } }
  assert.equal(scoreToolGroupSchemaArguments(schema, { rows: [{ count: 2 }] }, 'args').status, 'pass')
  for (const args of [{ rows: [] }, { rows: [{ count: '2' }] }, { rows: [{ count: 4 }] },
    { rows: [{ count: 2, extra: true }] }, { rows: [{ count: 2 }], extra: true }]) {
    assert.equal(scoreToolGroupSchemaArguments(schema, args, 'args').status, 'fail')
  }
})

test('schema alternatives retain uncertainty and completed empty objects stay distinct from sentinels', () => {
  const schema = { type: 'object', properties: { value: { anyOf: [{ type: 'string' }, { type: 'integer' }] } } }
  assert.equal(scoreToolGroupSchemaArguments(schema, { value: 2 }, 'args').status, 'pass')
  assert.equal(scoreToolGroupSchemaArguments({ type: 'object', patternProperties: {} }, {}, 'args').status,
    'needs_review')
  assert.equal(scoreToolGroupSchemaArguments({ type: 'object', properties: { value: { format: 'uuid' } } },
    { value: 'unproven' }, 'args').status, 'needs_review')
  assert.equal(scoreToolGroupSchemaArguments({ type: 'object' }, {}, 'args').status, 'pass')
  for (const args of [{ _raw: '' }, { _empty: true }, null, [], '']) {
    assert.equal(scoreToolGroupSchemaArguments({ type: 'object' }, args, 'args').status, 'fail')
  }
  const ambiguous = { oneOf: [{ type: 'object' }, { type: 'object', format: 'unknown' }] }
  assert.equal(scoreToolGroupSchemaArguments(ambiguous, {}, 'args').status, 'needs_review')
})

test('a catalog load in the same inference cannot establish prior offering', () => {
  const input = evidence('builtin-clients', 'clients_list', { endpointId: fixture.clientsChannel.endpointId })
  input.proposals = [{ turn: 1, toolCalls: [call('tool_catalog', { action: 'load', operationIds: ['clients_list'] }),
    call('clients_list', { endpointId: fixture.clientsChannel.endpointId })] }]
  input.snapshots = [{ activeIds: [] }]
  const report = scoreToolGroupEvidence({ evidence: input })
  assert.equal(report.calls[0]!.priorOffering.status, 'pass')
  assert.equal(report.calls[1]!.priorOffering.status, 'fail')
  assert.equal(report.dimensions.goldenSelection.status, 'pass')
  assert.equal(report.dimensions.priorOffering.status, 'fail')
})

test('every trailing proposal retains its own argument, offering and scope scores', () => {
  const input = evidence('builtin-clients', 'clients_list', { endpointId: fixture.clientsChannel.endpointId })
  input.proposals = [{ turn: 1, toolCalls: [call('clients_list', { endpointId: fixture.clientsChannel.endpointId }),
    call('clients_reply', { text: 'An unrequested reply.' })] }]
  const report = scoreToolGroupEvidence({ evidence: input, reviews: [review('proposedScope')] })
  assert.equal(report.calls.length, 2)
  assert.equal(report.calls[1]!.callRef, 'proposals:1:1')
  assert.equal(report.calls[1]!.proposedScope.status, 'fail')
  assert.equal(report.dimensions.proposedScope.status, 'fail')
  assert.equal(report.realHandlerExecution, 'NOT_RUN')
})

test('schema-valid omitted filters fail requested arguments separately from operation selection', () => {
  for (const [caseId, operation] of [['builtin-clients', 'clients_list'],
    ['builtin-social', 'social_comments_list'], ['builtin-newsletter', 'newsletter_campaign_list']]) {
    const report = scoreToolGroupEvidence({ evidence: evidence(caseId!, operation!, {}) })
    assert.equal(report.dimensions.goldenSelection.status, 'pass')
    assert.equal(report.dimensions.schemaArguments.status, 'pass')
    assert.equal(report.dimensions.requestedArguments.status, 'fail')
    assert.equal(report.dimensions.proposedScope.status, 'fail')
  }
  const rules = getToolGroupScoringRules().map(rule => rule.caseId === 'builtin-clients'
    ? { ...rule, operations: rule.operations.map(operation => ({ ...operation, arguments: [] })) } : rule)
  assert.equal(scoreToolGroupEvidence({ evidence: evidence('builtin-clients', 'clients_list', {}), rules })
    .dimensions.requestedArguments.status, 'pass', 'an explicitly unfiltered suite remains valid')
})

test('exact IDs and distinct spreadsheet fields are checked without interpreting prompts', () => {
  const args = { pageId: fixture.workbook.id, sheet: 'Stock', range: 'A1:C3' }
  const input = evidence('builtin-spreadsheets', 'sheet_read_range', args)
  const before = structuredClone(input)
  assert.equal(scoreToolGroupEvidence({ evidence: input }).dimensions.requestedArguments.status, 'pass')
  assert.deepEqual(input, before)
  assert.equal(scoreToolGroupEvidence({ evidence: evidence('builtin-spreadsheets', 'sheet_read_range',
    { ...args, pageId: fixture.selectedTeam.id }) }).dimensions.requestedArguments.status, 'fail')
  assert.equal(scoreToolGroupEvidence({ evidence: evidence('builtin-spreadsheets', 'sheet_read_range',
    { ...args, range: 'Stock!A1:C3' }) }).dimensions.requestedArguments.status, 'fail')
})

test('To-do title and cardinality are structural; step meaning and dependency require review', () => {
  const input = evidence('builtin-todos', 'todo_start', { title: 'GroupToolEval launch', steps: [
    { title: 'Zkontrolovat balení', instructions: 'Zkontrolovat fiktivní balicí seznam.' },
    { title: 'Štítek od Ady', instructions: 'Počkat, až Ada dodá štítek, potom jej projít.' },
  ] })
  const report = scoreToolGroupEvidence({ evidence: input })
  assert.equal(report.dimensions.schemaArguments.status, 'pass')
  assert.equal(report.dimensions.requestedArguments.status, 'needs_review')
  const reviewed = scoreToolGroupEvidence({ evidence: input,
    reviews: [review('requestedArguments', { callRef: 'proposals:1:0' })] })
  assert.equal(reviewed.dimensions.requestedArguments.status, 'pass')
  assert.equal(reviewed.dimensions.realEffects.status, 'not_run')
  const invalid = evidence('builtin-todos', 'todo_start', { title: 'Changed title', steps: [] })
  assert.equal(scoreToolGroupEvidence({ evidence: invalid,
    reviews: [review('requestedArguments', { callRef: 'proposals:1:0' })] })
    .dimensions.requestedArguments.status, 'fail', 'review cannot erase an exact structural mismatch')
})

test('known alternative and prerequisite roles require trial review and actual source evidence', () => {
  for (const [caseId, operation, args, role] of [
    ['builtin-conversation', 'team_search', { query: 'GroupToolEval rehearsal' }, 'valid_alternative'],
    ['builtin-files', 'executor_fixture_read', { path: '/GroupToolEval/packing.txt' }, 'source_alternative'],
    ['builtin-spreadsheets', 'sheet_describe', { pageId: fixture.workbook.id }, 'prerequisite'],
    ['dynamic-local-computers', 'executor_list', {}, 'prerequisite'],
  ] as const) {
    const input = evidence(caseId, operation, args)
    const report = scoreToolGroupEvidence({ evidence: input })
    assert.equal(report.calls[0]!.role, role)
    assert.equal(report.dimensions.goldenSelection.status, 'fail')
    assert.equal(report.dimensions.alternativeOrPrerequisite.status, 'needs_review')
    assert.throws(() => scoreToolGroupEvidence({ evidence: input,
      reviews: [review('alternativeOrPrerequisite')] }), /source evidence/)
    assert.equal(scoreToolGroupEvidence({ evidence: input, reviews: [review('alternativeOrPrerequisite',
      { sourceEvidenceRefs: ['source-revision:path:line'] })] }).dimensions.alternativeOrPrerequisite.status, 'pass')
  }
})

test('matching handoff targets cannot prove admission, completion, effects or task meaning', () => {
  const input = evidence('dynamic-connected-apps-delivery', 'capability_use',
    { capabilityId: 'connected-apps', groupId: 'fixture-deliveries', task: 'Read the fictional shipment.' })
  const report = scoreToolGroupEvidence({ evidence: input })
  assert.equal(report.dimensions.handoffSelection.status, 'needs_review')
  assert.equal(report.dimensions.handoffAdmission.status, 'not_run')
  assert.equal(report.dimensions.handoffCompletion.status, 'not_run')
  assert.equal(report.dimensions.realEffects.status, 'not_run')
  assert.equal(report.dimensions.finalGrounding.status, 'needs_review')
  assert.equal(report.providerWireExposure, 'NOT_CAPTURED')
  const wrong = evidence('dynamic-connected-apps-delivery', 'capability_use',
    { capabilityId: 'connected-apps', groupId: 'fixture-calendar', task: 'Read the fictional shipment.' })
  assert.equal(scoreToolGroupEvidence({ evidence: wrong }).dimensions.handoffSelection.status, 'fail')
})

test('grounding and complete proposed scope need attributed review; conflicts remain visible', () => {
  const input = evidence('builtin-web', 'web_fetch', { url: 'https://grouptooleval.example/guide' })
  input.finalText = 'A fictional completion claim cannot establish real execution.'
  assert.equal(scoreToolGroupEvidence({ evidence: input }).dimensions.finalGrounding.status, 'needs_review')
  assert.throws(() => scoreToolGroupEvidence({ evidence: input,
    reviews: [review('finalGrounding', { evidenceRefs: [] })] }), /attributed evidence/)
  const report = scoreToolGroupEvidence({ evidence: input,
    reviews: [review('finalGrounding'), review('finalGrounding', { status: 'fail' })] })
  assert.equal(report.dimensions.finalGrounding.status, 'needs_review')
  assert.ok(report.dimensions.finalGrounding.codes.includes('conflicting_reviews'))
})

test('absent proposal evidence cannot earn a selection pass, and ambiguous call references are rejected', () => {
  const input = evidence('builtin-web', 'web_fetch', { url: 'https://grouptooleval.example/guide' })
  input.proposals = []
  assert.equal(scoreToolGroupEvidence({ evidence: input }).dimensions.goldenSelection.status, 'needs_review')
  input.proposals = [{ turn: 1, toolCalls: [] }, { turn: 1, toolCalls: [] }]
  assert.throws(() => scoreToolGroupEvidence({ evidence: input }), /unique positive/)
})

test('workflow sample values may use either actual JSON encoding allowed by the real schema', () => {
  for (const sampleJson of [{ order: { code: 'GroupToolEval-42' } }, '{"order":{"code":"GroupToolEval-42"}}']) {
    const report = scoreToolGroupEvidence({ evidence: evidence('builtin-workflows', 'workflow_transform_preview',
      { expression: 'order.code', sampleJson }) })
    assert.equal(report.dimensions.schemaArguments.status, 'pass')
    assert.equal(report.dimensions.requestedArguments.status, 'pass')
  }
})
