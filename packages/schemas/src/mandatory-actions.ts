import { z } from 'zod'

export const MandatoryScopeSchema = z.enum(['team', 'organization', 'project'])
export const MandatoryAppRuleSchema = z.object({
  scopeType: MandatoryScopeSchema,
  scopeId: z.string().uuid(),
  sortOrder: z.number().int().min(0).max(10000),
})
export const MandatoryAppSettingsSchema = z.object({
  manageTeam: z.boolean(),
  manageOrganization: z.boolean(),
  rules: z.array(MandatoryAppRuleSchema),
})
// Add future action kinds here with their own completion check and dialog action.
export const PendingMandatoryActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('connect_app'),
    targetId: z.string().uuid(),
    title: z.string(),
    sortOrder: z.number().int(),
  }),
])
export type MandatoryScope = z.infer<typeof MandatoryScopeSchema>
export type MandatoryAppSettings = z.infer<typeof MandatoryAppSettingsSchema>
export type PendingMandatoryAction = z.infer<typeof PendingMandatoryActionSchema>
