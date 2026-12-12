import assert from 'node:assert/strict'
import test from 'node:test'
import { smsHeldPaymentPath } from '../src/facades/sms/payment-return.js'

const application = '9e90726b-163e-4bd9-869f-c986ae966e5e'
const number = (id: string, status: string, state: string | null, applicationId = application) => ({
  status, country: 'GB', applicationId,
  operation: state ? { id, kind: 'acquire', state } : null,
})

test('a return reopens the payment step for every held payment of the application', () => {
  const path = smsHeldPaymentPath([number('00000000-0000-4000-8000-000000000001', 'setup', 'awaiting_payment'),
    number('00000000-0000-4000-8000-000000000002', 'active', null),
    number('00000000-0000-4000-8000-000000000003', 'setup', 'awaiting_payment')])
  const url = new URL(path!, 'https://app.example')
  assert.equal(url.pathname, '/admin/phone-numbers/new')
  assert.equal(url.searchParams.get('application'), application)
  assert.equal(url.searchParams.get('step'), 'chooseNumber')
  assert.equal(url.searchParams.get('country'), 'GB')
  assert.equal(url.searchParams.get('operation'),
    '00000000-0000-4000-8000-000000000001,00000000-0000-4000-8000-000000000003')
})

test('nothing held, or nothing still waiting for its checkout, leaves the Numbers list', () => {
  assert.equal(smsHeldPaymentPath([]), null)
  assert.equal(smsHeldPaymentPath([number('00000000-0000-4000-8000-000000000001', 'unacquired', 'cancelled'),
    number('00000000-0000-4000-8000-000000000002', 'setup', 'succeeded'),
    number('00000000-0000-4000-8000-000000000003', 'active', null)]), null)
})
