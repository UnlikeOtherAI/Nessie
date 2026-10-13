import { z } from 'zod'
import { SmsDomainError } from './sms-domain.js'

const Result = z.object({ passed: z.boolean(), requirement_name: z.string().optional(),
  object_type: z.string().optional(), failure_reason: z.string().max(2000).nullable().optional(),
  error_code: z.number().int().nullable().optional(),
  invalid: z.array(z.object({ object_field: z.string(), failure_reason: z.string().max(2000) })).optional() })
/** Document attributes belong to their evidence requirement, even when an end-user field has the same name. */
export const smsEvaluationIssues = (results: unknown[]) => results.flatMap((raw) => {
  const result = Result.parse(raw)
  if (result.passed) return []
  if (result.requirement_name) {
    // Twilio's 22216 means the supporting document itself is absent; its attribute failures add no next step.
    if (result.error_code === 22216 && result.failure_reason) {
      return [{ key: result.requirement_name, message: result.failure_reason }]
    }
    const messages = [...new Set([result.failure_reason,
      ...(result.invalid ?? []).map((entry) => entry.failure_reason)]
      .filter((value): value is string => Boolean(value)))]
    return messages.length ? [{ key: result.requirement_name, message: messages.join(' ') }] : []
  }
  const fields = (result.invalid ?? []).map((entry) => ({ key: entry.object_field, message: entry.failure_reason }))
  if (result.failure_reason) fields.unshift({ key: result.requirement_name ?? result.object_type ?? 'evidence',
    message: result.failure_reason })
  return fields
})
export class SmsEvaluationFailure extends SmsDomainError {
  constructor(readonly issues: { key: string; message: string }[]) { super('APPLICATION_NONCOMPLIANT') }
}
