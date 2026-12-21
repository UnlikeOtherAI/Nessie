import type { BuiltinToolDefinition } from './builtin-tools-types.js'
const owner = { type: 'object', properties: { kind: { type: 'string', enum: ['outcome_job', 'ticket_work'] },
  id: { type: 'string', format: 'uuid' } }, required: ['kind', 'id'], additionalProperties: false }
const spec = { type: 'object', properties: { schemaVersion: { const: 1 },
  objective: { type: 'string', minLength: 1, maxLength: 16000 },
  criteria: { type: 'array', minItems: 1, maxItems: 64, items: { type: 'object', properties: {
    id: { type: 'string', minLength: 1 }, requirement: { type: 'string', minLength: 1 }, required: { type: 'boolean' },
  }, required: ['id', 'requirement'], additionalProperties: false } },
}, required: ['schemaVersion', 'objective', 'criteria'], additionalProperties: false }
export const GOAL_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  { id: 'create_goal', requiresLiveRequester: true, category: 'agents', label: 'Set goal', safe: false,
    summary: 'Enable a continuing assignment only on the person’s explicit request.',
    description: 'Use only when the current person explicitly requests a continuing goal. Ask a concise clarification '
      + 'when consent is ambiguous. Ordinary questions, ticket attachments and ordinary outcome jobs do not enable '
      + 'goal mode. Preserve exact requirements and stable criterion ids. This grants no tools or team setup approval. '
      + 'A paused, blocked or unfinished goal cannot be silently replaced. Effort targets are advisory; keep working until the goal is complete or there is a concrete blocker.',
    parameters: { type: 'object', properties: { spec }, required: ['spec'] } },
  { id: 'get_goal', category: 'agents', label: 'Read goal', safe: true,
    summary: 'Read the explicitly assigned goal and its current suspension.',
    description: 'Read the bound goal, or a named authorized owner, through current source and team access checks. '
      + 'Reading a goal never binds an unrelated question to it or resumes it.',
    parameters: { type: 'object', properties: { owner } } },
  { id: 'update_goal', category: 'agents', label: 'Report goal result', safe: false,
    summary: 'Complete with criterion evidence, or register a precise blocker or wait.',
    description: 'Only update the goal bound to this run. Complete requires every required criterion id, result and '
      + 'persisted evidence. A fluent summary does not settle unresolved access/helpers/questions. For a text answer, '
      + 'supply answer to persist it first; then complete with its returned messageId. A file is unnecessary. '
      + 'The model may not resume a user pause. Amend scope only when the current live person '
      + 'explicitly asks for that change; ambiguous requests need clarification. Preserve original requirements and '
      + 'stable criterion ids unless expressly changed. Amendment is unavailable to background runs and helpers. '
      + 'A wait names its durable dependency.',
    parameters: { type: 'object', properties: { owner, revision: { type: 'integer', minimum: 1 },
      action: { type: 'string', enum: ['complete', 'blocked', 'waiting', 'amend'] }, answer: { type: 'string' }, spec,
      suspension: { type: 'object', properties: {
        reason: { type: 'string', enum: ['blocked', 'helper', 'question', 'approval', 'access'] },
        detail: { type: 'string' }, dependencyId: { type: 'string' },
      }, required: ['reason', 'detail'], additionalProperties: false },
      evidence: { type: 'array', items: { type: 'object', properties: {
        criterionId: { type: 'string' }, result: { type: 'string', enum: ['satisfied', 'unsatisfied'] },
        evidence: { type: 'object', properties: { kind: { type: 'string', enum: ['answer', 'artifact', 'receipt'] },
          messageId: { type: 'string', format: 'uuid' }, artifactId: { type: 'string', format: 'uuid' },
          runId: { type: 'string', format: 'uuid' }, toolCallId: { type: 'string', format: 'uuid' },
        }, required: ['kind'] },
      }, required: ['criterionId', 'result', 'evidence'], additionalProperties: false } },
    }, required: ['revision', 'action'] } },
]
