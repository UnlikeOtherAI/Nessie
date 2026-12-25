import { z } from 'zod'

const PageStepSchema = z.object({
  /** The saved content to go to, through the version restore route. */
  versionId: z.string().uuid(),
  /** What the change that is taken back, or made again, said about itself. */
  note: z.string().nullable(),
})
export type PageStep = z.infer<typeof PageStepSchema>

/** Where Undo and Redo lead from the page as it is saved now. Null where there is nothing that way. */
export const PageStepsSchema = z.object({ undo: PageStepSchema.nullable(), redo: PageStepSchema.nullable() })
export type PageSteps = z.infer<typeof PageStepsSchema>
