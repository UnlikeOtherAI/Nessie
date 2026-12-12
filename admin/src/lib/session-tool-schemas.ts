const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength })
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false,
})
const observation = text(80)
const id = { type: 'string', format: 'uuid' }
const index = { type: 'integer', minimum: 0, maximum: 200 }
const offset = { type: 'integer', minimum: 0, maximum: 32_000 }
export const SESSION_TOOL_SCHEMAS = {
  inspect: object({}),
  read: object({ observation, messageIndex: index, partIndex: index, offset,
    sequence: { type: 'integer', minimum: 1, maximum: 2_147_483_647 } }, ['observation']),
  request: object({ observation, requestId: text(160),
    field: { enum: ['title', 'justification', 'command', 'cwd', 'diff', 'tool', 'input', 'question', 'files'] },
    index, offset }, ['observation', 'requestId', 'field']),
  send: object({ observation, id, mode: { enum: ['managed', 'queue', 'push'] }, message: text(8_000) }),
  interrupt: object({ observation, id }),
  answer: object({ observation, id, answer: object({ requestId: text(160),
    decision: { enum: ['accept', 'accept_for_session', 'decline', 'cancel'] }, feedback: text(4_000),
    answers: { type: 'array', maxItems: 8, items: object({ questionId: text(160),
      values: { type: 'array', minItems: 1, maxItems: 12, items: text(4_000) } }) },
  }, ['requestId']) }),
  status: object({ id }),
} as const
