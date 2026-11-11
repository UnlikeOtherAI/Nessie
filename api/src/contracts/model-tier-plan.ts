import { ModelResidencyScopeSchema } from '@nessie/schemas'
import { z } from 'zod'

export {
  ModelResidencySettingsSchema,
  ModelTierOffersSchema,
  ModelTierPlanSettingsSchema,
  WriteModelResidencyBodySchema,
  WriteModelTierPlanBodySchema,
} from '@nessie/schemas'

/** `?scope=organization`, or `?scope=team&teamId=<id>`. */
export const ModelResidencyQuerySchema = z.object({
  scope: ModelResidencyScopeSchema,
  teamId: z.string().uuid().optional(),
}).strict()
