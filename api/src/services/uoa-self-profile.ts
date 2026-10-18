import { z } from 'zod'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { loadUoaDelegatedIdentitySettings, readUoaOrgMe, UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError } from '@nessie/runtime'
import type { UoaDirectoryRefreshDeps } from './uoa-directory-refresh.js'

const SelfIdentity = z.object({ subject: z.string().min(1), display_name: z.string().min(1).nullable(),
  email: z.string().email().nullable(), avatar_image_url: z.string().url().nullable() })

/** Current self-only canonical profile, from the same admitted /org/me read as the hierarchy. */
export const readCurrentUoaSelfProfile = async (
  identity: UoaSessionIdentity | undefined, deps: UoaDirectoryRefreshDeps,
) => {
  if (!identity || identity.tokenVersion === null) throw new UoaOrgRequestRejectedError('UOA_SESSION_REQUIRED', 403)
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  if (!settings) throw new UoaOrgRequestUnavailableError('UOA_PROFILE_UNAVAILABLE')
  const payload = await readUoaOrgMe(settings, { ...identity, tokenVersion: identity.tokenVersion }, deps,
    deps.uoaReadScope)
  const parsed = z.object({ self_identity: SelfIdentity, org:z.object({org_id:z.string().min(1)}) }).safeParse(payload)
  if (!parsed.success) throw new UoaOrgRequestUnavailableError('UOA_PROFILE_INVALID')
  if (parsed.data.self_identity.subject !== identity.subject || parsed.data.org.org_id !== identity.organizationId) {
    throw new UoaOrgRequestRejectedError('UOA_PROFILE_SCOPE_MISMATCH', 403)
  }
  const person = parsed.data.self_identity
  return { email: person.email, displayName: person.display_name, avatarUrl: person.avatar_image_url ?? undefined }
}
