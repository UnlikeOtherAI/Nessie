import { z } from 'zod'
import { MeResponseSchema, OrganizationSummarySchema } from './identity.js'
import { ThemeSettingsSchema } from './custom-theme.js'
import { BillingAccessSchema } from './billing-access.js'
import { SiteAgentPilotSchema } from './site-agent-chat.js'
import { ApiErrorSchema } from '@nessie/executor-protocol/api'

export const ShellBootQuerySchema = z.object({
  host: z.string().trim().min(1).max(253).optional(),
  team: z.string().trim().min(1).max(63).optional(),
})

/** Each projection is the single endpoint's DTO, never a second shell model. */
export const ShellBootMembersSchema = z.object({
  me: MeResponseSchema,
  organization: OrganizationSummarySchema,
  themes: ThemeSettingsSchema,
  // Local installs do not have UOA billing admission.
  billingAccess: BillingAccessSchema.nullable(),
  tenantTeam: z.object({ team: z.object({ externalOrgId: z.string(), externalTeamId: z.string() }).nullable() }),
  siteAgentPilot: SiteAgentPilotSchema,
})
export type ShellBootMembers = z.infer<typeof ShellBootMembersSchema>
export const ShellBootRefusalSchema = ApiErrorSchema.shape.error.extend({
  status: z.number().int().min(400).max(599),
})
export type ShellBootRefusal = z.infer<typeof ShellBootRefusalSchema>
export const ShellBootSchema = ShellBootMembersSchema.extend({
  organization: OrganizationSummarySchema.optional(),
  billingAccess: BillingAccessSchema.nullable().optional(),
  themes: ThemeSettingsSchema.optional(),
  tenantTeam: ShellBootMembersSchema.shape.tenantTeam.optional(),
  siteAgentPilot: SiteAgentPilotSchema.optional(),
  refusals: z.object({ organization: ShellBootRefusalSchema.optional(), themes: ShellBootRefusalSchema.optional(),
    billingAccess: ShellBootRefusalSchema.optional(), tenantTeam: ShellBootRefusalSchema.optional(),
    siteAgentPilot: ShellBootRefusalSchema.optional() }).optional(),
}).superRefine((value, context) => {
  for (const key of ['organization', 'themes', 'billingAccess', 'tenantTeam', 'siteAgentPilot'] as const) {
    if ((value[key] === undefined) === (value.refusals?.[key] === undefined)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: 'Expected an answer or its refusal' })
    }
  }
})
export type ShellBoot = z.infer<typeof ShellBootSchema>
