import { z } from 'zod'

/** Nessie displays live UOA state; it never configures or enables customer SSO. */
export const OrganizationSsoStatusSchema = z.object({
  version: z.literal(1),
  mode: z.enum(['uoa', 'local']),
  connections: z.array(z.object({
    id: z.string().min(1), displayName: z.string().min(1), protocol: z.enum(['oidc', 'saml']),
    status: z.enum(['draft', 'testing', 'active', 'disabled', 'suspended']),
  }).strict()),
  enforcement: z.enum(['off', 'required_for_verified_domains', 'required_for_all_members']),
  canManage: z.boolean(),
}).strict()
export type OrganizationSsoStatus = z.infer<typeof OrganizationSsoStatusSchema>

export const OrganizationSsoManagementContinuationSchema = z.object({
  managementUrl: z.string().url(), expiresAt: z.string().datetime(),
}).strict()
export type OrganizationSsoManagementContinuation = z.infer<typeof OrganizationSsoManagementContinuationSchema>

/** Opaque UOA-issued one-use intent; it selects a flow and grants no admission. */
export const SsoIntentSchema = z.string().min(43).max(128).regex(/^[A-Za-z0-9_-]+$/)


export const OrganizationSsoBrowserEntryRequestSchema = z.object({ ssoIntent: SsoIntentSchema }).strict()
export const OrganizationSsoBrowserEntrySchema = z.object({ browserSignInUrl: z.string().url() }).strict()
export type OrganizationSsoBrowserEntry = z.infer<typeof OrganizationSsoBrowserEntrySchema>
