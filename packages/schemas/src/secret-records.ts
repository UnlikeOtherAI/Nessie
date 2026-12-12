import { z } from 'zod'

import { ExecutorSsoVerificationSchema } from '@nessie/executor-protocol'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

import { isHttpUrl } from './apps.js'

/** Mirrors `SECRET_SCOPE_ORDER` in `secret-precedence.ts` (broadest first). */
const SecretRecordScopeTypeSchema = z.enum(['organization', 'team', 'project', 'personal'])

/**
 * The non-secret details a person keeps beside a login
 * (docs/secret-management-spec.md → "Login details"): who signs in, where, and
 * a line about it. They are metadata, never the value, so they are listed with
 * the secret and never go to the vault. Bounds are the contract both ends use.
 */
export const SECRET_FIELD_LIMITS = { note: 1_000, userName: 200, webAddress: 2_048 } as const

const CONTROL = /[\u0000-\u001f\u007f]/u
// A note keeps its line breaks and tabs, nothing else.
const NOTE_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/u

/** A typed address without a scheme is a web address; only http and https are kept. */
export const normalizeWebAddress = (value: string): string => {
  const trimmed = value.trim()
  if (!trimmed) return ''
  return /^[a-z][a-z0-9+.-]*:/iu.test(trimmed) ? trimmed : `https://${trimmed}`
}

/** An optional field: absent leaves it, `null` or an empty string clears it. */
const optionalField = (schema: z.ZodType<string>) => z.union([z.null(), z.string()])
  .transform((value) => (value === null || value.trim() === '' ? null : value.trim()))
  .pipe(z.union([z.null(), schema]))
  .optional()

export const SecretUserNameSchema = z.string().max(SECRET_FIELD_LIMITS.userName)
  .refine((value) => !CONTROL.test(value), 'A user name is one line.')
/** The existing URL rule (`isHttpUrl`, `apps.ts`): shown to a person, never dialled. */
export const SecretWebAddressSchema = z.string().max(SECRET_FIELD_LIMITS.webAddress)
  .refine(isHttpUrl, 'Use an http or https address.')
export const SecretNoteSchema = z.string().max(SECRET_FIELD_LIMITS.note)
  .refine((value) => !NOTE_CONTROL.test(value), 'A note is plain text.')

/** Sent by `POST /api/v1/workflows/secrets` and `PATCH /api/v1/workflows/secrets/:reference`. */
export const SecretLoginFieldsInputSchema = z.object({
  userName: optionalField(SecretUserNameSchema),
  webAddress: optionalField(SecretWebAddressSchema),
  note: optionalField(SecretNoteSchema),
})
export type SecretLoginFieldsInput = z.input<typeof SecretLoginFieldsInputSchema>

/**
 * The secret-metadata record the admin renders on the Secrets page. Lives
 * here — not `api/src/contracts/secrets.ts` — because the admin has no
 * import path into `api/src`; the API contract file re-exports this schema
 * so route handlers keep one import surface (docs/architecture.md, "shared
 * runtime schemas"). Metadata only: no value, ciphertext, or vault path is
 * ever part of this shape (docs/secret-management-spec.md → "Authority
 * split").
 */
export const SecretRecordSchema = z.object({
  reference: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  provider: z.string().nullable(),
  userName: z.string().nullable(),
  webAddress: z.string().nullable(),
  note: z.string().nullable(),
  scopeType: SecretRecordScopeTypeSchema,
  scopeId: z.string().uuid(),
  locked: z.boolean(),
  rotatedAt: TimestampSchema.nullable(),
  expiresAt: TimestampSchema.nullable(),
  status: z.enum(['active', 'revoked', 'expired']),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  /**
   * Whether the person reading may manage this secret — change it, replace
   * its value, and see it (`canManageSecret`). It decides which rows offer
   * Show, Copy and Edit; the server still decides each request.
   */
  viewerMayManage: z.boolean(),
})
export type SecretRecord = z.infer<typeof SecretRecordSchema>

/**
 * Showing a secret to a person (docs/secret-management-spec.md → "Showing a
 * secret"). A proof of presence lasts this long for the session that gave it,
 * and a shown value hides itself after the second constant.
 */
export const SECRET_REVEAL_FRESHNESS_SECONDS = 300
export const SECRET_REVEAL_HIDE_AFTER_SECONDS = 30

/** How this session proves the person is present: their password, a code from the sign-in service, or not at all. */
export const SecretRevealVerificationMethodSchema = z.enum(['password', 'sso_code', 'unavailable'])
export type SecretRevealVerificationMethod = z.infer<typeof SecretRevealVerificationMethodSchema>

export const SecretRevealVerificationStateSchema = z.object({
  method: SecretRevealVerificationMethodSchema,
  verifiedUntil: TimestampSchema.nullable(),
}).strict()
export type SecretRevealVerificationState = z.infer<typeof SecretRevealVerificationStateSchema>

export const SecretRevealChallengeSchema = z.object({
  challengeId: z.string().uuid(),
  expiresAt: TimestampSchema,
  twoFactorRequired: z.boolean(),
}).strict()
export type SecretRevealChallenge = z.infer<typeof SecretRevealChallengeSchema>

export const VerifySecretRevealBodySchema = z.union([
  z.object({ currentPassword: z.string().min(1).max(1_024) }).strict(),
  z.object({ verification: ExecutorSsoVerificationSchema }).strict(),
])
export type VerifySecretRevealBody = z.infer<typeof VerifySecretRevealBodySchema>

/** The one response that carries a value. Sent `no-store`, never cached, never logged. */
export const SecretRevealSchema = z.object({
  value: z.string(),
  hideAfterSeconds: z.number().int().positive(),
}).strict()
export type SecretReveal = z.infer<typeof SecretRevealSchema>
