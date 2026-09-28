import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'

import enGB from '../src/i18n/locales/en-GB/commsCrm.json'
import {
  crmConnectFailure, crmSaveFailure, DEEPCRM_DEFAULT_MAPPING, invalidMappingFields,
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
    invalidMappingFields({ objectType: '', displayNameAttribute: 'Full Name', emailAttribute: '' }),
    ['objectType', 'displayNameAttribute'],
  )
  assert.deepEqual(
    invalidMappingFields({ objectType: ' person ', displayNameAttribute: 'name', emailAttribute: 'e-mail' }),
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

test('a DeepCRM sign-in failure distinguishes an unsaved CRM from an outage', () => {
  assert.equal(crmConnectFailure(new ApiClientError('', 'CRM_SCOPE_NOT_FOUND', 404)).messageKey,
    'errors.saveBeforeConnecting')
  assert.equal(crmConnectFailure(new ApiClientError('', 'MCP_OAUTH_DISCOVERY_FAILED', 502)).messageKey,
    'errors.deepCrmSignInUnavailable')
  assert.equal(crmConnectFailure(new ApiClientError('', 'RATE_LIMITED', 429)).messageKey,
    'errors.tooManyAttempts')
})

test('every key the mapping can return has en-GB copy', () => {
  const keys = new Set<string>(['errors.mappingField'])
  const codes = [
    'CRM_CONNECTOR_UNAVAILABLE', 'CRM_UOA_SCOPE_REQUIRED', 'CRM_SETUP_FORBIDDEN', 'CRM_SCOPE_NOT_FOUND',
    'CRM_AUTHORITY_POPULATED', 'CRM_PORTAL_MISMATCH', 'CRM_PORTAL_UNKNOWN', 'CRM_UNAUTHORIZED',
    'CRM_UNAVAILABLE', 'CRM_UPSTREAM_ERROR', 'CRM_INVALID_RESPONSE', undefined,
  ]
  for (const status of [400, 401, 403, 404, 409, 429, 500, 502, 503]) {
    for (const code of codes) {
      keys.add(crmSaveFailure(new ApiClientError('', code, status)).messageKey)
      keys.add(crmConnectFailure(new ApiClientError('', code, status)).messageKey)
    }
  }
  for (const field of ['accessToken', 'dedicatedScopeConfirmed']) {
    keys.add(crmSaveFailure(new ApiClientError('', 'VALIDATION_ERROR', 400, {
      fieldErrors: { [field]: ['Invalid'] },
    })).messageKey)
  }
  for (const key of keys) assert.equal(typeof copy(key), 'string', `missing copy for settings.${key}`)
})
