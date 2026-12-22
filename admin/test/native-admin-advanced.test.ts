import assert from 'node:assert/strict'
import test from 'node:test'
import { nativeAdminPage } from '@nessie/screen-bar'
import { inferenceModelKeys } from '../src/facades/inference-models/keys'

test('policy tabs and operator plan tabs have separate native addresses', () => {
  for (const query of ['', '?tab=audio', '?tab=models']) assert.equal(nativeAdminPage('/admin/models' + query), 'models')
  for (const query of ['?tab=eu', '?teamId=other', '?tab=audio&tab=models', '?page=2']) {
    assert.equal(nativeAdminPage('/admin/models' + query), undefined)
  }
  assert.equal(nativeAdminPage('/admin/advanced/models?tab=eu'), 'superModels')
  assert.equal(nativeAdminPage('/admin/advanced/models?tab=audio'), undefined)
  assert.equal(nativeAdminPage('/admin/advanced/models?model=proof&tab=models&page=1'), 'superModels')
})

test('model offers, scope and permission refusals are private to the current viewer', () => {
  const viewer = { organisation: 'studio', user: 'owner', team: 'blue', roles: ['owner'] }
  for (const change of [{ user: 'reader' }, { team: 'red' }, { roles: ['member'] }, { organisation: 'another' }]) {
    const other = { ...viewer, ...change }
    assert.notDeepEqual(inferenceModelKeys.tierOffers(viewer), inferenceModelKeys.tierOffers(other))
    assert.notDeepEqual(inferenceModelKeys.residency(viewer, 'team', 'blue'),
      inferenceModelKeys.residency(other, 'team', 'blue'))
  }
  assert.notDeepEqual(inferenceModelKeys.tierOffers(viewer, 'actor'), inferenceModelKeys.tierOffers(viewer))
})
