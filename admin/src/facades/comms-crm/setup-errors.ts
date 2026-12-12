import { ApiClientError } from '@nessie/client-core'

/**
 * Why a Customer CRM save was refused, as a key under `commsCrm:settings.`
 * plus the mapping fields the server named.
 *
 * The page is these mutations' only failure surface. Before this existed every
 * refusal — an empty mapping field, a DeepCRM connector the instance never
 * installed, a team with linked customers — reached the person as the same
 * "Something went wrong. Try again." toast, which gave them nothing to change.
 */

export const DEEPCRM_MAPPING_FIELDS = ['objectType', 'displayNameAttribute', 'emailAttribute', 'phoneAttribute'] as const
export type DeepCrmMappingField = typeof DEEPCRM_MAPPING_FIELDS[number]

/** The server's own pattern for a DeepCRM object or attribute key. */
export const DEEPCRM_KEY_PATTERN = /^[a-z][a-z0-9_]*$/

/**
 * DeepCRM's standard CRM template stores customers as `person` records named
 * by `name`. A team on a custom schema edits these; a team on the template
 * saves without having to know the keys.
 */
export const DEEPCRM_DEFAULT_MAPPING: Record<DeepCrmMappingField, string> = {
  objectType: 'person',
  displayNameAttribute: 'name',
  emailAttribute: 'emails',
  phoneAttribute: 'phones',
}

export type CrmSetupFailure = {
  messageKey: string
  fields: DeepCrmMappingField[]
}

const REQUIRED_FIELDS: DeepCrmMappingField[] = ['objectType', 'displayNameAttribute']

/** The fields a save would be refused for, checked before anything is posted. */
export const invalidMappingFields = (
  mapping: Record<DeepCrmMappingField, string>,
): DeepCrmMappingField[] => DEEPCRM_MAPPING_FIELDS.filter((field) => {
  const value = mapping[field].trim()
  if (!value) return REQUIRED_FIELDS.includes(field)
  return !DEEPCRM_KEY_PATTERN.test(value)
})

const serverFieldNames = (details: unknown): string[] => {
  if (typeof details !== 'object' || details === null || !('fieldErrors' in details)) return []
  const fieldErrors = (details as { fieldErrors?: Record<string, unknown> }).fieldErrors ?? {}
  return Object.keys(fieldErrors)
}

const SAVE_REFUSALS: Record<string, string> = {
  CRM_CONNECTOR_UNAVAILABLE: 'errors.deepCrmNotInstalled',
  CRM_UOA_SCOPE_REQUIRED: 'uoaRequired',
  CRM_SETUP_FORBIDDEN: 'adminRequired',
  CRM_SCOPE_NOT_FOUND: 'errors.teamUnavailable',
  CRM_AUTHORITY_POPULATED: 'errors.authorityPopulated',
  CRM_PORTAL_MISMATCH: 'errors.portalMismatch',
  CRM_PORTAL_UNKNOWN: 'errors.hubSpotUnreachable',
}

/**
 * The CRM's own answer while the save checked it: the same server codes mean a
 * refused token for HubSpot but a refused sign-in or DeepCRM setup for DeepCRM.
 */
const PROVIDER_REFUSALS: Record<'deepcrm' | 'hubspot', Record<string, string>> = {
  deepcrm: {
    CRM_UNAUTHORIZED: 'errors.deepCrmRefused',
    CRM_UNAVAILABLE: 'errors.deepCrmUnreachable',
    CRM_UPSTREAM_ERROR: 'errors.deepCrmUnreachable',
    CRM_INVALID_RESPONSE: 'errors.deepCrmUnreachable',
  },
  hubspot: {
    CRM_UNAUTHORIZED: 'errors.hubSpotTokenRefused',
    CRM_UNAVAILABLE: 'errors.hubSpotUnreachable',
    CRM_UPSTREAM_ERROR: 'errors.hubSpotUnreachable',
    CRM_INVALID_RESPONSE: 'errors.hubSpotUnreachable',
  },
}

const mappingFieldsNamed = (details: unknown): DeepCrmMappingField[] => {
  if (typeof details !== 'object' || details === null || !('fields' in details)) return []
  const fields = (details as { fields?: unknown }).fields
  return Array.isArray(fields) ? DEEPCRM_MAPPING_FIELDS.filter((field) => fields.includes(field)) : []
}

export const crmSaveFailure = (
  error: unknown,
  provider: 'deepcrm' | 'hubspot' = 'deepcrm',
): CrmSetupFailure => {
  if (!(error instanceof ApiClientError)) return { messageKey: 'saveFailed', fields: [] }
  if (error.code === 'CRM_MAPPING_NOT_FOUND') {
    return { messageKey: 'errors.mappingNotFound', fields: mappingFieldsNamed(error.details) }
  }
  if (error.code === 'VALIDATION_ERROR') {
    const named = serverFieldNames(error.details)
    const fields = DEEPCRM_MAPPING_FIELDS.filter((field) => named.includes(field))
    if (fields.length) return { messageKey: 'errors.mappingField', fields }
    if (named.includes('accessToken')) return { messageKey: 'errors.hubSpotTokenInvalid', fields: [] }
    if (named.includes('dedicatedScopeConfirmed')) {
      return { messageKey: 'errors.dedicatedScopeRequired', fields: [] }
    }
  }
  const known = error.code ? SAVE_REFUSALS[error.code] ?? PROVIDER_REFUSALS[provider][error.code] : undefined
  if (known) return { messageKey: known, fields: [] }
  if (error.status === 401) return { messageKey: 'errors.signInAgain', fields: [] }
  return { messageKey: 'saveFailed', fields: [] }
}
