import { z } from 'zod'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { withUoaOrgRosterSubjectAssertion } from './uoa-org-members.js'
import {
  orgPath, requireSettings, rosterRequest, UoaRosterUnavailableError,
  type UoaRosterDeps,
} from './uoa-org-request.js'

const pronounsPreset = z.enum([
  'he_him', 'she_her', 'they_them', 'any_pronouns', 'ask_me', 'prefer_not_to_say', 'custom',
])
const selfProfileSchema = z.object({
  id: z.string().min(1), email: z.string().email(), name: z.string().nullable(),
  pronouns_preset: pronounsPreset.nullable(), pronouns_custom: z.string().nullable(),
  pronouns_display: z.string().nullable(), avatar_url: z.string().url(), avatar_image_url: z.string().url(),
  twofa_enabled: z.boolean(), created_at: z.string().datetime(),
})
export type UoaSelfProfile = z.infer<typeof selfProfileSchema>

const selfPatchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  pronouns_preset: pronounsPreset.nullable().optional(),
  pronouns_custom: z.string().trim().min(1).max(120).nullable().optional(),
}).strict().refine((patch) => Object.keys(patch).length > 0, 'A profile field is required')
export type UoaSelfProfilePatch = z.infer<typeof selfPatchSchema>

const displaySchema = z.object({
  id: z.string().min(1), name: z.string().nullable(), deleted: z.boolean(),
  avatar_image_url: z.string().url().optional(),
})
export type UoaHistoricalDisplay = z.infer<typeof displaySchema>

const readSelf = async (
  identity: UoaSessionIdentity,
  init: { method: 'GET' | 'PATCH'; body?: UoaSelfProfilePatch },
  deps: UoaRosterDeps,
): Promise<UoaSelfProfile> => {
  const subjectDeps = withUoaOrgRosterSubjectAssertion(identity.organizationId, identity, deps)
  const payload = await rosterRequest(requireSettings(), '/profile/me', init, subjectDeps)
  const profile = selfProfileSchema.safeParse(payload)
  if (!profile.success || profile.data.id !== identity.subject) {
    throw new UoaRosterUnavailableError('The self profile response did not match the asserted subject')
  }
  return profile.data
}

/** Internal migration adapter: original-subject read, no durable mirror or fallback. */
export const readUoaSelfProfile = (
  identity: UoaSessionIdentity,
  deps: UoaRosterDeps = {},
): Promise<UoaSelfProfile> => readSelf(identity, { method: 'GET' }, deps)

/** Email and factor mutations are deliberately absent from U3's self contract. */
export const updateUoaSelfProfile = (
  identity: UoaSessionIdentity,
  patch: UoaSelfProfilePatch,
  deps: UoaRosterDeps = {},
): Promise<UoaSelfProfile> => readSelf(identity, { method: 'PATCH', body: selfPatchSchema.parse(patch) }, deps)

/** Current caller admission and target provenance both belong to the exact original org. */
export const readUoaHistoricalDisplay = async (
  input: { externalOrgId: string; subject: string; identity: UoaSessionIdentity },
  deps: UoaRosterDeps = {},
): Promise<UoaHistoricalDisplay> => {
  const subjectDeps = withUoaOrgRosterSubjectAssertion(input.externalOrgId, input.identity, deps)
  const payload = await rosterRequest(requireSettings(),
    `${orgPath(input)}/users/${encodeURIComponent(input.subject)}/display`, { method: 'GET' }, subjectDeps)
  const display = displaySchema.safeParse(payload)
  if (!display.success || display.data.id !== input.subject
    || display.data.deleted && display.data.avatar_image_url) {
    throw new UoaRosterUnavailableError('The historical display response did not match its original reference')
  }
  return display.data
}
