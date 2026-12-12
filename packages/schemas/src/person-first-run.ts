import { z } from 'zod'

/**
 * Which first-run steps a person has passed in an organisation: each one they
 * finished (`done`) or put off (`later`), so a person who leaves in the middle
 * comes back to the next one, on any device. A personal-only setting
 * (`personal-only-settings.ts`): only its owner writes it, at their own level.
 *
 * The steps are the screen's own names; the server keeps them and never reads
 * them. Today the family's Setup (`admin/src/family/setup`) is the one first
 * run, so its row is per family (a family is one organisation with one team).
 * See docs/standards/setup-flows.md → "A first run".
 */
export const FIRST_RUN_SETTING_KEY = 'person.firstRun'

export const FIRST_RUN_STEP_STATES = ['done', 'later'] as const
export const FirstRunStepStateSchema = z.enum(FIRST_RUN_STEP_STATES)
export type FirstRunStepState = z.infer<typeof FirstRunStepStateSchema>

/** A step's name: a short lower-case word, so a stored row stays small and plain. */
export const FirstRunStepIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)
export const FIRST_RUN_MAX_STEPS = 16

export const FirstRunProgressSchema = z.object({
  steps: z.record(FirstRunStepIdSchema, FirstRunStepStateSchema)
    .refine((steps) => Object.keys(steps).length <= FIRST_RUN_MAX_STEPS, 'Too many steps.'),
}).strict()
export type FirstRunProgress = z.infer<typeof FirstRunProgressSchema>

/** A stored row, or no steps passed when there is none or it does not parse. */
export const parseFirstRunProgress = (stored: unknown): FirstRunProgress => {
  const parsed = FirstRunProgressSchema.safeParse(stored)
  return parsed.success ? parsed.data : { steps: {} }
}
