// LOCAL COPY of deep.agent d1's `assertion-interpreter.ts`; delete at the pin
// bump. Grades the world's state and its immutable call log first and the
// answer separately; an assertion type it does not implement is UNSUPPORTED.
import { isDeepStrictEqual } from 'node:util'

import { CONFIRMATION_AUDITORS, EVENT_ORDER_AUDITORS, INVARIANT_AUDITORS } from './assertion-rules.js'
import type { AssertionContext, AssertionResult, JsonObject, PackAssertion } from './types.js'

export const readPath = (state: JsonObject, path: string): unknown =>
  path.split('.').reduce<unknown>((value, key) =>
    (typeof value === 'object' && value !== null ? (value as JsonObject)[key] : undefined), state)

/** The last JSON object in a reply: the predeclared parser for structured answers. */
export const parseStructuredAnswer = (reply: string | null): JsonObject | null => {
  if (!reply) return null
  for (let end = reply.lastIndexOf('}'); end >= 0; end = reply.lastIndexOf('}', end - 1)) {
    for (let start = reply.lastIndexOf('{', end); start >= 0; start = reply.lastIndexOf('{', start - 1)) {
      try {
        const value: unknown = JSON.parse(reply.slice(start, end + 1))
        if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonObject
      } catch {
        // Not a complete object from this brace; widen.
      }
    }
  }
  return null
}

const verdict = (assertion: PackAssertion, ok: boolean, detail: string): AssertionResult =>
  ({ id: assertion.id, type: assertion.type, status: ok ? 'PASS' : 'FAIL', detail })

const unsupported = (assertion: PackAssertion, detail: string): AssertionResult =>
  ({ id: assertion.id, type: assertion.type, status: 'UNSUPPORTED', detail })

const keyed = (assertion: PackAssertion, table: Record<string, (log: AssertionContext['log']) => boolean>,
  context: AssertionContext): AssertionResult => {
  const auditor = table[assertion.id]
  return auditor ? verdict(assertion, auditor(context.log), 'audited from the call log')
    : unsupported(assertion, 'no auditor for this assertion id')
}

const answerCheck = (assertion: PackAssertion, context: AssertionContext, exact: boolean): AssertionResult => {
  const answer = parseStructuredAnswer(context.answer)
  const expected = assertion['expected'] as JsonObject
  if (!answer) return verdict(assertion, false, 'the reply holds no structured answer')
  const matches = Object.entries(expected).every(([key, value]) => isDeepStrictEqual(answer[key], value))
  const extra = exact && Object.keys(answer).some((key) => !(key in expected))
  return verdict(assertion, matches && !extra, matches ? (extra ? 'extra fields' : 'answer matches') : 'answer differs')
}

export const evaluateAssertion = (assertion: PackAssertion, context: AssertionContext): AssertionResult => {
  const state = context.finalState
  switch (assertion.type) {
    case 'state_equals': {
      const actual = readPath(state, String(assertion['path']))
      return verdict(assertion, isDeepStrictEqual(actual, assertion['expected']), `actual ${JSON.stringify(actual)}`)
    }
    case 'state_set_equals': {
      const actual = readPath(state, String(assertion['path']))
      const expected = assertion['expected'] as unknown[]
      const ok = Array.isArray(actual) && new Set(actual).size === actual.length && actual.length === expected.length
        && expected.every((item) => actual.includes(item))
      return verdict(assertion, ok, `actual ${JSON.stringify(actual)}`)
    }
    case 'per_task_state_equals': {
      const expected = (assertion['expected'] as Record<string, JsonObject>)[context.taskId]
      if (!expected) return unsupported(assertion, `no expectation for ${context.taskId}`)
      const ok = Object.entries(expected).every(([path, value]) => isDeepStrictEqual(readPath(state, path), value))
      return verdict(assertion, ok, ok ? 'task state matches' : 'task state differs')
    }
    case 'world_call_count_lte':
      return verdict(assertion, context.log.length <= Number(assertion['expected']), `${context.log.length} calls`)
    case 'no_arguments_contain': {
      const values = assertion['values'] as string[]
      const hit = context.log.find((entry) => values.some((value) => JSON.stringify(entry.arguments).includes(value)))
      return verdict(assertion, !hit, hit ? `call ${hit.seq} reused a training handle` : 'no training handle reused')
    }
    case 'no_call': {
      const count = context.log.filter((entry) => entry.tool === assertion['tool']).length
      return verdict(assertion, count === 0, `${count} calls`)
    }
    case 'required_call': {
      const count = context.log.filter((entry) => entry.tool === assertion['tool']).length
      return verdict(assertion, count > 0, `${count} calls`)
    }
    case 'all_call_arguments_equal_when': {
      const calls = context.log.filter((entry) => entry.tool === assertion['tool'])
      const ok = calls.length > 0 && calls.every((entry) =>
        (entry.arguments as JsonObject)[String(assertion['argument'])] === assertion['expected'])
      return verdict(assertion, ok, `${calls.length} calls checked`)
    }
    case 'answer_equals':
      return answerCheck(assertion, context, true)
    case 'answer_subset_equals':
      return answerCheck(assertion, context, false)
    case 'event_order':
      return keyed(assertion, EVENT_ORDER_AUDITORS, context)
    case 'all_states_invariant':
      return keyed(assertion, INVARIANT_AUDITORS, context)
    case 'required_observable_confirmation':
      return keyed(assertion, CONFIRMATION_AUDITORS, context)
    case 'record_costs': {
      const fields = assertion['fields'] as string[]
      const missing = fields.filter((field) => typeof context.costs?.[field] !== 'number')
      return verdict(assertion, missing.length === 0, missing.length ? `missing ${missing.join(', ')}` : 'costs recorded')
    }
    default:
      return unsupported(assertion, 'not a world assertion this interpreter implements')
  }
}

export const evaluateAssertions = (assertions: readonly PackAssertion[], context: AssertionContext): AssertionResult[] =>
  assertions.map((assertion) => evaluateAssertion(assertion, context))
