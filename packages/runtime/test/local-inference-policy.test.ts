import assert from 'node:assert/strict'
import test from 'node:test'
import { DOCUMENT_PUBLIC_LINKS_SETTING_KEY } from '@nessie/schemas'
import {
  LOCAL_INFERENCE_ENABLED_SETTING_KEY,
  isAdminAuthoredScopedSettingKey,
  isLocalInferenceEnabledValue,
} from '../src/local-inference-policy.js'

test('administrator-authored settings are registered by their exact keys', () => {
  assert.equal(isAdminAuthoredScopedSettingKey(LOCAL_INFERENCE_ENABLED_SETTING_KEY), true)
  assert.equal(isAdminAuthoredScopedSettingKey(DOCUMENT_PUBLIC_LINKS_SETTING_KEY), true)
  assert.equal(isAdminAuthoredScopedSettingKey('documents.publicLinks.extra'), false)
  assert.equal(isAdminAuthoredScopedSettingKey('inference.localAgents.enabled.extra'), false)
  assert.equal(isAdminAuthoredScopedSettingKey('appearance.theme'), false)
})

test('local-inference enablement accepts booleans only', () => {
  assert.equal(isLocalInferenceEnabledValue(true), true)
  assert.equal(isLocalInferenceEnabledValue(false), true)
  assert.equal(isLocalInferenceEnabledValue('true'), false)
  assert.equal(isLocalInferenceEnabledValue(null), false)
})
