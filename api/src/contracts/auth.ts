import { AuthProviderResponseTypeSchema, SsoIntentSchema, UserPreferencesSchema } from '@nessie/schemas'
import { z } from 'zod'

import { NonEmptyStringSchema } from './shared.js'

export const SsoThemeSchema = z.enum([
  'nessie',
  'nebula',
  'midnight',
  'daylight',
  'blckwhte',
  'forest',
  'ocean',
  'sunset',
  'rose',
  'graphite',
  'sandstone',
  'contrast',
])
export type SsoTheme = z.infer<typeof SsoThemeSchema>

export const AuthProviderDescriptorSchema = z.object({
  providerId: NonEmptyStringSchema,
  type: AuthProviderResponseTypeSchema,
  label: NonEmptyStringSchema,
  enabled: z.boolean(),
  autoRedirect: z.boolean(),
  url: z.string().url().optional(),
  // UOA on a deployment whose teams have addresses: the registered redirect a
  // browser asks for so that a team's sign-in finishes on the team's own
  // address, and the domain its pending sign-in is kept on for that round trip.
  teamSignIn: z.object({ redirectUri: z.string().url(), cookieDomain: NonEmptyStringSchema }).optional(),
})
export type AuthProviderDescriptor = z.infer<typeof AuthProviderDescriptorSchema>

export const AuthProviderAuthorizeQuerySchema = z.object({
  ssoIntent: SsoIntentSchema.optional(),
  codeChallenge: NonEmptyStringSchema,
  redirectUri: z.string().url(),
  state: NonEmptyStringSchema,
  theme: SsoThemeSchema.optional(),
  organizationId: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/).optional(),
  teamHint: z.string().trim().min(1).max(256).regex(/^[A-Za-z0-9_-]+$/).optional(),
  // Adding another account to this browser: the provider must show its account
  // chooser rather than silently reuse the account it is already signed into.
  // OIDC's own value, forwarded as-is; UOA passes it on to Google. Selects a
  // provider screen and grants nothing.
  prompt: z.literal('select_account').optional(),
})
export type AuthProviderAuthorizeQuery = z.infer<typeof AuthProviderAuthorizeQuerySchema>

export const SsoConfigQuerySchema = z.object({
  theme: SsoThemeSchema.optional(),
  organizationId: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/).optional(),
  // The family's look, written only by a sign-in that finishes on the family
  // address or in the family app (`signInInterfaceOf`).
  interface: z.literal('family').optional(),
  teamInterface: z.enum(['family', 'work']).optional(),
})

export const BootstrapModeResponseSchema = z.object({
  bootstrapMode: z.literal(true),
  bootstrapUrl: z.literal('/bootstrap'),
})

export const BootstrapRequestSchema = z.object({
  bootstrapToken: z.string().uuid(),
  email: z.string().email(),
  displayName: NonEmptyStringSchema,
  password: z.string().min(8),
})

// Any string: the server validates it as a permitted handoff target before
// reading anything from it, and a malformed one is ignored rather than
// failing sign-in (`readHandoffTarget`).
const BrowserHandoffTargetSchema = z.object({ targetUrl: z.string() })

export const LoginRequestSchema = z.object({
  code: z.string().min(1).optional(),
  codeVerifier: z.string().min(1).optional(),
  email: z.string().email().optional(),
  locale: UserPreferencesSchema.shape.language.optional(),
  // Strict discriminant for a team-switch reauthorization: the exact UOA
  // org/team the renewed session must land on. Valid ONLY as a complete
  // providerId=uoa code exchange accompanied by a current Bearer Nessie
  // session for the same immutable UOA subject — an unauthenticated caller has
  // no account to recover, so any missing/invalid/revoked/local-session use is
  // refused before the upstream exchange runs. Identity is the UOA subject,
  // never the exchanged email.
  expectedTeam: z.object({
    organizationId: z.string().trim().min(1).max(256),
    teamId: z.string().trim().min(1).max(256),
  }).optional(),
  // Where the browser goes once signed in (docs/standards/team-hosts.md). A
  // UOA exchange whose directory holds the team it names answers
  // `tenantHandoff`; anything else is ignored, never refused.
  browserHandoff: BrowserHandoffTargetSchema.optional(),
  // A browser on the shared entry names no address: it will open whichever
  // team the exchange signs it into. A UOA exchange answers that team's own
  // address as `tenantHandoff`, as a team switch does, so the browser does not
  // ask for the address and a proof afterwards. `browserHandoff` wins when
  // both are sent; a team with no address leaves the field out.
  activeTeamHandoff: z.literal(true).optional(),
  // A team switch with no browser: with `expectedTeam`, providerId=uoa and a
  // current Bearer session, and no code, UOA issues the target's session from
  // the sign-in this session already holds (`exchangeRecoveryTeamSession`).
  teamSession: z.literal(true).optional(),
  password: z.string().min(1).optional(),
  providerId: NonEmptyStringSchema.optional(),
  redirectUri: z.string().url().optional(),
  theme: SsoThemeSchema.optional(),
  organizationId: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/).optional(),
})

// Change the signed-in user's local-account password. Only valid for accounts
// that have a password (SSO accounts have none and are rejected server-side).
export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
})

export const UoaTeamSwitchRequestSchema = z.object({
  organizationId: z.string().trim().min(1).max(256),
  teamId: z.string().trim().min(1).max(256),
  // Answer the switched team's address with a handoff proof (`tenantHandoff`).
  browserHandoff: z.boolean().optional(),
})

/**
 * Switch the signed-in session to a different organisation / project / team.
 *
 * The handler used to read this body as a raw cast and check the three fields
 * for truthiness, in a file whose other handler validates with a zod contract
 * (2026-09-05 review, F1-5). Ids are local database uuids, so a value that is
 * not one cannot name a row and is refused at the boundary rather than
 * reaching Prisma.
 */
export const SwitchContextBodySchema = z.object({
  organizationId: z.string().uuid(),
  projectId: z.string().uuid(),
  teamId: z.string().uuid(),
})
export type SwitchContextBody = z.infer<typeof SwitchContextBodySchema>
