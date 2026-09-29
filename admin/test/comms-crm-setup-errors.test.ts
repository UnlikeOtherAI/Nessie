import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'

import enGB from '../src/i18n/locales/en-GB/commsCrm.json'
import {
  crmSaveFailure, DEEPCRM_DEFAULT_MAPPING, invalidMappingFields,
} from '../src/facades/comms-crm/setup-errors.js'

const copy = (key: string): unknown => key.split('.')
  .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], enGB.settings)

test('the standard DeepCRM template mapping is valid as prefilled', () => {
  // The fields used to start empty, so a first Save posted '' and was refused
  // with a generic "Something went wrong" toast.
  assert.deepEqual(invalidMappingFields(DEEPCRM_DEFAULT_MAPPING), [])
})

test('an empty or malformed mapping is caught before anything is posted', () => {
  assert.deepEqual(
    invalidMappingFields({ objectType: '', displayNameAttribute: 'Full Name', emailAttribute: '', phoneAttribute: '' }),
    ['objectType', 'displayNameAttribute'],
  )
  assert.deepEqual(
    invalidMappingFields({ objectType: ' person ', displayNameAttribute: 'name', emailAttribute: 'e-mail', phoneAttribute: '' }),
    ['emailAttribute'],
  )
})

test('a DeepCRM connector the instance never installed says so', () => {
  const failure = crmSaveFailure(new ApiClientError(
    'DeepCRM connector is not installed.', 'CRM_CONNECTOR_UNAVAILABLE', 503,
  ))
  assert.deepEqual(failure, { messageKey: 'errors.deepCrmNotInstalled', fields: [] })
})

test('a server validation refusal lands on the mapping fields it names', () => {
  const failure = crmSaveFailure(new ApiClientError('Invalid request payload', 'VALIDATION_ERROR', 400, {
    fieldErrors: { displayNameAttribute: ['Invalid'] }, formErrors: [],
  }))
  assert.deepEqual(failure, { messageKey: 'errors.mappingField', fields: ['displayNameAttribute'] })
})

test('each save refusal reuses the page copy for the same condition', () => {
  assert.equal(crmSaveFailure(new ApiClientError('', 'CRM_UOA_SCOPE_REQUIRED', 409)).messageKey, 'uoaRequired')
  assert.equal(crmSaveFailure(new ApiClientError('', 'CRM_SETUP_FORBIDDEN', 403)).messageKey, 'adminRequired')
  assert.equal(crmSaveFailure(new ApiClientError('', 'CRM_AUTHORITY_POPULATED', 409)).messageKey,
    'errors.authorityPopulated')
  // An unrecognised failure still falls back to the page's own sentence.
  assert.equal(crmSaveFailure(new ApiClientError('', 'SOMETHING_NEW', 500)).messageKey, 'saveFailed')
  assert.equal(crmSaveFailure(new TypeError('Failed to fetch')).messageKey, 'saveFailed')
})

test('a mapping the team\'s DeepCRM does not hold lands on the fields it names', () => {
  const failure = crmSaveFailure(new ApiClientError('DeepCRM has no "lead" object type.', 'CRM_MAPPING_NOT_FOUND', 409, {
    fields: ['objectType'],
  }))
  assert.deepEqual(failure, { messageKey: 'errors.mappingNotFound', fields: ['objectType'] })
})

test('the CRM\'s own refusal is named for the CRM being saved', () => {
  // The same server code is a refused token for HubSpot but a refused UOA
  // sign-in for DeepCRM; showing HubSpot copy for DeepCRM sent people hunting
  // for a token that does not exist.
  const refused = new ApiClientError('', 'CRM_UNAUTHORIZED', 403)
  const down = new ApiClientError('', 'CRM_UNAVAILABLE', 503)
  assert.equal(crmSaveFailure(refused, 'deepcrm').messageKey, 'errors.deepCrmRefused')
  assert.equal(crmSaveFailure(refused, 'hubspot').messageKey, 'errors.hubSpotTokenRefused')
  assert.equal(crmSaveFailure(down, 'deepcrm').messageKey, 'errors.deepCrmUnreachable')
  assert.equal(crmSaveFailure(down, 'hubspot').messageKey, 'errors.hubSpotUnreachable')
})

test('every key the mapping can return has en-GB copy', () => {
  const keys = new Set<string>(['errors.mappingField'])
  const codes = [
    'CRM_CONNECTOR_UNAVAILABLE', 'CRM_UOA_SCOPE_REQUIRED', 'CRM_SETUP_FORBIDDEN', 'CRM_SCOPE_NOT_FOUND',
    'CRM_AUTHORITY_POPULATED', 'CRM_PORTAL_MISMATCH', 'CRM_PORTAL_UNKNOWN', 'CRM_UNAUTHORIZED',
    'CRM_UNAVAILABLE', 'CRM_UPSTREAM_ERROR', 'CRM_INVALID_RESPONSE', 'CRM_MAPPING_NOT_FOUND', undefined,
  ]
  for (const status of [400, 401, 403, 404, 409, 429, 500, 502, 503]) {
    for (const code of codes) {
      for (const provider of ['deepcrm', 'hubspot'] as const) {
        keys.add(crmSaveFailure(new ApiClientError('', code, status), provider).messageKey)
      }
    }
  }
  for (const field of ['accessToken', 'dedicatedScopeConfirmed']) {
    keys.add(crmSaveFailure(new ApiClientError('', 'VALIDATION_ERROR', 400, {
      fieldErrors: { [field]: ['Invalid'] },
    })).messageKey)
  }
  for (const key of keys) assert.equal(typeof copy(key), 'string', `missing copy for settings.${key}`)
})
