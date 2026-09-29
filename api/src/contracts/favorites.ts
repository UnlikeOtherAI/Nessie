import { FavoriteRecordSchema, FavoriteTargetTypeSchema } from '@nessie/schemas'
import { z } from 'zod'

// The records are shared with the admin's saved sidebar reads.
export { FavoriteRecordSchema, FavoriteTargetTypeSchema }
export type FavoriteTargetType = z.infer<typeof FavoriteTargetTypeSchema>
export type FavoriteRecord = z.infer<typeof FavoriteRecordSchema>

export const FavoriteTargetParamsSchema = z.object({
  targetId: z.string().uuid(),
  targetType: FavoriteTargetTypeSchema,
})
export type FavoriteTargetParams = z.infer<typeof FavoriteTargetParamsSchema>
