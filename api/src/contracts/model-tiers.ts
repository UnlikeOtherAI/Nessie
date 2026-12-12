import { ModelTierScopeSchema } from '@nessie/schemas'
import { z } from 'zod'

export {
  EffectiveModelTiersSchema,
  InstallationModelTiersSettingsSchema,
  ModelTiersSettingsSchema,
  WriteInstallationModelTiersBodySchema,
  WriteModelTiersSettingsBodySchema,
} from '@nessie/schemas'

/** `?scope=organization`, or `?scope=team&teamId=<id>`. */
export const ModelTierSettingsQuerySchema = z.object({
  scope: ModelTierScopeSchema,
  teamId: z.string().uuid().optional(),
}).strict()
