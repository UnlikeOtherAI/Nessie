import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveBack } from '../src/navigation/back'
import { createPhoneHistoryLedger, recordPhoneHistory } from '../src/navigation/phone-navigation-ledger'

test('Finance settings returns to the payroll setup caller or to Admin on a cold direct visit', () => {
  const pathname = '/admin/finance'
  const origin = '/finance/live/payroll/people/import?step=choose'
  const state = { financeSettingsPayrollOrigin: origin }
  const ledger = recordPhoneHistory(createPhoneHistoryLedger('payroll', origin), 'PUSH', 'settings', pathname)
  assert.deepEqual(resolveBack({ pathname, ledger, owners: null, state }),
    { kind: 'route', label: 'Back', mode: 'pop', to: origin, swipeable: true })
  assert.deepEqual(resolveBack({ pathname, ledger: null, owners: null, state }),
    { kind: 'route', label: 'Back', mode: 'replace', to: origin, swipeable: true })
  assert.deepEqual(resolveBack({ pathname, ledger: null, owners: null }),
    { kind: 'route', label: 'Back to Admin', mode: 'replace', to: '/admin', swipeable: true })
  for (const invalid of ['/finance/live/payroll/../../settings', '//example.com']) {
    assert.deepEqual(resolveBack({ pathname, ledger: null, owners: null,
      state: { financeSettingsPayrollOrigin: invalid } }),
    { kind: 'route', label: 'Back to Admin', mode: 'replace', to: '/admin', swipeable: true })
  }
})
