import assert from 'node:assert/strict'
import test from 'node:test'
import { UoaEntitlementAuthorizationError } from '@nessie/runtime'
import { prepareRecoveryAuthorityRead } from '../src/apps/app-recovery-offer.js'

test('recovery skips only an explicit live-authority denial', async () => {
  assert.equal(await prepareRecoveryAuthorityRead(async () => {
    throw new UoaEntitlementAuthorizationError('denied')
  }), null)
})

test('recovery propagates UOA outages and unexpected preparation failures for retry', async () => {
  const unavailable = new UoaEntitlementAuthorizationError('unavailable')
  await assert.rejects(prepareRecoveryAuthorityRead(async () => { throw unavailable }), unavailable)
  const unexpected = new Error('configuration failure')
  await assert.rejects(prepareRecoveryAuthorityRead(async () => { throw unexpected }), unexpected)
})
