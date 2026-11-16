import { z } from 'zod'
import { ApiErrorSchema } from '@nessie/executor-protocol/api'

export const CompositeRefusalSchema = ApiErrorSchema.shape.error.extend({
  status: z.number().int().min(400).max(599),
})
export type CompositeRefusal = z.infer<typeof CompositeRefusalSchema>

/** Require exactly one DTO or refusal for every optional composite member. */
export const validateCompositeOutcomes = (value: Record<string, unknown>, keys: readonly string[],
  context: z.RefinementCtx,
): void => {
  const refusals = value.refusals as Record<string, unknown> | undefined
  for (const key of keys) {
    if ((value[key] === undefined) === (refusals?.[key] === undefined)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: 'Expected an answer or its refusal' })
    }
  }
}
