import { ModelResidencyScopeSchema } from '@nessie/schemas'
import { z } from 'zod'

export {
  ModelResidencySettingsSchema,
  ModelTierOffersSchema,
  ModelTierPlanSettingsSchema,
  WriteModelLevelAccessBodySchema,
  WriteModelResidencyBodySchema,
  WriteModelResidencyRequiredBodySchema,
  WriteModelTierPlanBodySchema,
} from '@nessie/schemas'

/** `?scope=organization[&teamId=<working team>]`, or `?scope=team&teamId=<id>`. */
export const ModelResidencyQuerySchema = z.object({
  scope: ModelResidencyScopeSchema,
  teamId: z.string().uuid().optional(),
}).strict()
