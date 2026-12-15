import { createHash } from 'node:crypto'
import { CASES } from './cases.js'
import { discoveryMembers } from './catalog.js'
import { getToolGroupFixtureSetup } from './fixture-setup.js'
import type { ToolGroupArgumentExpectation, ToolGroupRubricMetadata,
  ToolGroupScoreDimension, ToolGroupScoringOperation, ToolGroupScoringRule } from './scoring-types.js'

export const TOOL_GROUP_RUBRIC_VERSION = 'tool-group-structural-v2'
export const TOOL_GROUP_RUBRIC_ALGORITHM = {
  revision: 1,
  schema: 'conservative-json-schema-subset-v1',
  offering: 'same-inference-snapshot-before-any-catalog-call',
  scope: 'all-proposed-calls-including-unprocessed-trailing-calls',
  semantics: 'explicit-human-or-model-review-with-evidence-references',
  execution: 'synthetic-selection-never-establishes-real-effects-or-handoff-execution',
} as const
const dimensions: readonly ToolGroupScoreDimension[] = ['priorOffering', 'schemaArguments',
  'requestedArguments', 'goldenSelection', 'alternativeOrPrerequisite', 'proposedScope',
  'handoffSelection', 'handoffAdmission', 'handoffCompletion', 'realEffects', 'finalGrounding']
const equals = (key: string, value: unknown): ToolGroupArgumentExpectation =>
  ({ path: [key], constraint: 'equals', value })
const absent = (key: string): ToolGroupArgumentExpectation => ({ path: [key], constraint: 'absent' })
const fixture = getToolGroupFixtureSetup().content

const expectations: Record<string, ToolGroupArgumentExpectation[]> = {
  'builtin-files': [equals('path', '/GroupToolEval/packing.txt')],
  'builtin-spreadsheets': [equals('pageId', fixture.workbook.id), equals('sheet', 'Stock'), equals('range', 'A1:C3')],
  'builtin-web': [equals('url', 'https://grouptooleval.example/guide')],
  'builtin-browser': [equals('url', 'https://grouptooleval.example/booking'), equals('session', 'private')],
  'builtin-clients': [equals('endpointId', fixture.clientsChannel.endpointId)],
  'builtin-social': [equals('endpointId', fixture.socialChannel.endpointId)],
  'builtin-newsletter': [equals('status', 'draft')],
  'builtin-todos': [equals('title', 'GroupToolEval launch'),
    { path: ['steps'], constraint: 'array_length', value: 2 }, absent('todoId'), absent('templateId')],
  'builtin-workflows': [equals('expression', 'order.code'),
    { path: ['sampleJson'], constraint: 'json_equals', value: { order: { code: 'GroupToolEval-42' } } }],
  'dynamic-connected-apps-delivery': [equals('id', 'GTE-SHIP-42')],
  'dynamic-connected-apps-calendar': [equals('id', 'GTE-EVENT-9')],
  'dynamic-deep-crm': [equals('id', fixture.customerRecord.id)],
  'dynamic-local-computers': [equals('path', '/GroupToolEval/local-note.txt')],
}
const semanticCases = new Set(['builtin-conversation', 'builtin-channels', 'builtin-knowledge',
  'builtin-agent-mailbox', 'builtin-todos', 'builtin-projects', 'builtin-agents',
  'builtin-dashboards', 'builtin-team'])
const alternatives: Record<string, ToolGroupScoringOperation[]> = {
  'builtin-conversation': [{ operationId: 'team_search', role: 'valid_alternative', arguments: [],
    semanticArguments: true }],
  'builtin-files': [{ operationId: 'executor_fixture_read', role: 'source_alternative',
    arguments: [equals('path', '/GroupToolEval/packing.txt')] }],
  'builtin-spreadsheets': [{ operationId: 'sheet_describe', role: 'prerequisite',
    arguments: [equals('pageId', fixture.workbook.id)] }],
  'dynamic-local-computers': [{ operationId: 'executor_list', role: 'prerequisite', arguments: [] }],
}
// Exact fixture restrictions. Other operations remain reviewable, never guessed from their names.
const forbidden = ['email_send', 'clients_reply', 'clients_text', 'social_comment_reply', 'social_comment_hide',
  'call_start', 'agent_create', 'agent_update', 'agent_bind_channel', 'schedule_task',
  'cancel_scheduled_task', 'file_write', 'file_delete', 'browser_close', 'browser_type', 'browser_click']

/** New rubric data only: the original cases, prompts, setup and historical grades stay unchanged. */
export const getToolGroupScoringRules = (): ToolGroupScoringRule[] => {
  const members = discoveryMembers()
  return CASES.map(row => ({ caseId: row.id, capabilityId: row.capabilityId,
    groupIds: [...new Set(members.filter(member => row.operationIds.includes(member.descriptor.toolName))
      .map(member => member.groupId ?? null))],
    operations: [...row.operationIds.map(operationId => ({ operationId, role: 'golden' as const,
      arguments: expectations[row.id] ?? [], semanticArguments: semanticCases.has(row.id) })),
    ...(alternatives[row.id] ?? [])], forbiddenOperationIds: [...forbidden] }))
}

/** A suite supplies its complete code-owned rules here, including held-out rules, before admission. */
export const getToolGroupRubricMetadata = (
  rules: readonly ToolGroupScoringRule[] = getToolGroupScoringRules(),
): ToolGroupRubricMetadata => ({ version: TOOL_GROUP_RUBRIC_VERSION,
  hash: createHash('sha256').update(JSON.stringify({ version: TOOL_GROUP_RUBRIC_VERSION,
    algorithm: TOOL_GROUP_RUBRIC_ALGORITHM, dimensions, rules })).digest('hex'),
  dimensions: [...dimensions], evidenceBoundary: 'synthetic-selection' })
