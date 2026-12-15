import type { UoaSessionIdentity } from '@nessie/schemas'
import { loadUoaDelegatedIdentitySettings, readUoaOrgMe, UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError, type UoaDelegatedIdentitySettings, type UoaOrgRequestDeps,
  type UoaOrgMeRequestScope } from '@nessie/runtime'
import { parseUoaTeamDirectoryPayload, type UoaTeamDirectory } from './uoa-team-directory.js'

export type UoaDirectoryRefreshDeps = Omit<UoaOrgRequestDeps, 'subjectAssertion'> & {
  settings?: UoaDelegatedIdentitySettings | null
  uoaReadScope?: UoaOrgMeRequestScope
}

/** One API-backed hierarchy source. Request-scoped/in-flight sharing never serves stale answers. */
export const readCurrentUoaTeamDirectory = async (
  identity: UoaSessionIdentity | undefined, deps: UoaDirectoryRefreshDeps = {},
): Promise<UoaTeamDirectory> => {
  if (!identity || identity.tokenVersion === null) {
    throw new UoaOrgRequestRejectedError('UOA_SESSION_REQUIRED', 403)
  }
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  if (!settings) throw new UoaOrgRequestUnavailableError('UOA_DIRECTORY_UNAVAILABLE')
  const payload = await readUoaOrgMe(settings, { ...identity, tokenVersion: identity.tokenVersion }, deps,
    deps.uoaReadScope)
  const org = payload && typeof payload === 'object' ? (payload as { org?: unknown }).org : null
  if (!org || typeof org !== 'object' || Array.isArray(org)
    || (org as { org_id?: unknown }).org_id !== identity.organizationId) {
    throw new UoaOrgRequestUnavailableError('UOA_DIRECTORY_SCOPE_INVALID')
  }
  const directory = parseUoaTeamDirectoryPayload(payload, settings.authBaseUrl)
  if (!directory) throw new UoaOrgRequestUnavailableError('UOA_DIRECTORY_INVALID')
  return directory
}
