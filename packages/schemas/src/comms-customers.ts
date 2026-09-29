import { z } from 'zod'

/** Customer records remain in the selected CRM; Nessie carries scoped keys only. */
export const CommsCustomerKeySchema = z.object({
  provider: z.enum(['deepcrm', 'hubspot']),
  orgId: z.string().min(1),
  teamId: z.string().min(1),
  recordId: z.string().min(1),
})
export type CommsCustomerKey = z.infer<typeof CommsCustomerKeySchema>

export const CommsCustomerSummarySchema = z.object({
  key: CommsCustomerKeySchema,
  displayName: z.string(),
  companyLabel: z.string().optional(),
  lifecycle: z.string().optional(),
  ownerLabel: z.string().optional(),
  sourceVersion: z.string().optional(),
  fetchedAt: z.string(),
})
export type CommsCustomerSummary = z.infer<typeof CommsCustomerSummarySchema>

export const CommsCustomerProviderPageSchema = z.object({
  records: z.array(CommsCustomerSummarySchema),
  nextCursor: z.string().nullable(),
})
export type CommsCustomerProviderPage = z.infer<typeof CommsCustomerProviderPageSchema>

export const CommsCustomerDirectoryPageSchema = CommsCustomerProviderPageSchema.extend({
  scopes: z.array(z.object({
    teamId: z.string().uuid(),
    provider: CommsCustomerKeySchema.shape.provider,
    status: z.string(),
    nextCursor: z.string().nullable(),
  })),
})
export type CommsCustomerDirectoryPage = z.infer<typeof CommsCustomerDirectoryPageSchema>

export const CommsCustomerAuthoritiesSchema = z.object({
  catalogEntryId: z.string(),
  /**
   * Whether this Nessie instance can reach DeepCRM for its readers (it holds
   * Nessie's DeepCRM app key and a UOA signer). There is nothing to connect
   * per person: each reader's own UOA sign-in is carried to DeepCRM.
   */
  deepCrmAvailable: z.boolean().optional(),
  canLink: z.boolean().optional(),
  teams: z.array(z.object({
    id: z.string().uuid(),
    name: z.string(),
    externalOrgId: z.string().nullable(),
    externalTeamId: z.string().nullable(),
    canConfigure: z.boolean(),
  })),
  authorities: z.array(z.object({
    teamId: z.string().uuid(),
    externalOrgId: z.string().nullable(),
    externalTeamId: z.string().nullable(),
    provider: CommsCustomerKeySchema.shape.provider,
    providerAccountId: z.string().nullable(),
    objectType: z.string().nullable(),
    displayNameAttribute: z.string().nullable(),
    emailAttribute: z.string().nullable(),
  })),
})
export type CommsCustomerAuthorities = z.infer<typeof CommsCustomerAuthoritiesSchema>

export const CommsCustomerLinkSchema = z.discriminatedUnion('status', [
  z.object({ id: z.string().uuid(), status: z.literal('restricted') }),
  z.object({
    id: z.string().uuid(),
    status: z.literal('ready'),
    customer: CommsCustomerSummarySchema,
    verification: z.enum(['suggested', 'linked', 'verified']),
  }),
])
export const CommsCustomerLinksSchema = z.object({ links: z.array(CommsCustomerLinkSchema) })
export type CommsCustomerLinks = z.infer<typeof CommsCustomerLinksSchema>
