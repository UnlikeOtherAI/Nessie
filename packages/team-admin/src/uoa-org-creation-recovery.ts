import { requireSettings, rosterRequest, UoaRosterRejectedError, UoaRosterUnavailableError,
  type UoaRosterDeps } from './uoa-org-request.js'
import type { UoaProvisionedTeam } from './uoa-org-provisioning.js'

/** Public registration references only; no credential or identity projection. */
export type UoaCreationContract = {
  version: 1
  registrationId: string
  baseUrl: string
  domain: string
  configUrl: string
}
export type UoaCreationBinding = { key: string; contract: UoaCreationContract }

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9._:-]{1,200}$/.test(value)

/** Discovery must succeed before a new operation is recorded or dispatched. */
export const discoverUoaCreationContract = async (deps: UoaRosterDeps): Promise<UoaCreationContract> => {
  const settings = requireSettings()
  const result = record(await rosterRequest(settings, '/org/creation-contract', { method: 'GET' }, deps))
  if (result?.version !== 1 || result.capability !== 'org_creation_recovery_v1'
    || !identifier(result.registrationId)) {
    throw new UoaRosterUnavailableError('[uoa] durable creation recovery is not available')
  }
  return { version: 1, registrationId: result.registrationId,
    baseUrl: settings.baseUrl, domain: settings.domain, configUrl: settings.configUrl }
}

/** A changed deployment cannot reinterpret an uncertain operation as absent. */
export const uoaCreationHeaders = (binding: UoaCreationBinding) => {
  const current = requireSettings()
  const original = binding.contract
  if (original.version !== 1 || original.baseUrl !== current.baseUrl
    || original.domain !== current.domain || original.configUrl !== current.configUrl
    || !identifier(original.registrationId) || !/^[A-Za-z0-9._:-]{16,200}$/.test(binding.key)) {
    throw new UoaRosterRejectedError('[uoa] creation origin changed', 409, 'CREATION_REGISTRATION_CHANGED')
  }
  return { key: binding.key, registrationId: original.registrationId }
}

/** Only an authenticated, exact-operation absence permits the original POST. */
export const lookupUoaCreation = async (
  binding: UoaCreationBinding,
  parentOrgId: string | null,
  deps: UoaRosterDeps,
): Promise<UoaProvisionedTeam | null> => {
  const creation = uoaCreationHeaders(binding)
  const path = parentOrgId === null ? '/org/organisations/creation-status'
    : `/org/organisations/${encodeURIComponent(parentOrgId)}/teams/creation-status`
  let payload: unknown
  try { payload = await rosterRequest(requireSettings(), path, { method: 'GET', creation }, deps) }
  catch (error) {
    if (error instanceof UoaRosterRejectedError && error.statusCode === 404
      && error.upstreamCode === 'CREATION_OPERATION_NOT_FOUND') return null
    throw error
  }
  const result = record(payload)
  if (result?.status !== 'committed' || !identifier(result.organisationId) || !identifier(result.teamId)
    || parentOrgId !== null && result.organisationId !== parentOrgId) {
    throw new UoaRosterUnavailableError('[uoa] invalid creation recovery response')
  }
  return { externalOrgId: result.organisationId, externalTeamId: result.teamId }
}
