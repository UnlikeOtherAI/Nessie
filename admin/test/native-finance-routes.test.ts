import assert from 'node:assert/strict'
import test from 'node:test'
import { isAndroidNativePage, isNativeFinanceRoute, nativeStackForm } from '../src/lib/native-shell'
import { nativeStackScopeOf } from '../src/navigation/native-stack'
import { canPresentNativeChatLocation } from '../src/layouts/admin-shell/native-chat-location'

test('Finance requires the installed capability, the work app and the selected API', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const origin = 'https://app.example'
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin } } })
  try {
    const info = { app: 'nessie', chatApiOrigin: origin, formFactor: 'phone', nativeFinance: ['expenseReview'] }
    const ios = { ...info, platform: 'ios', nativeClients: ['inbox'] }
    const android = { ...info, platform: 'android', androidPages: 2 as const }
    const home = { nativeFinance: ['home'] }
    assert.equal(isNativeFinanceRoute('/finance', { ...ios, ...home }), false)
    assert.equal(isAndroidNativePage('/finance', { ...android, ...home }), false)
    assert.equal(isNativeFinanceRoute('/finance', { ...ios, ...home, formFactor: 'ipad' }), true)
    assert.equal(isAndroidNativePage('/finance', { ...android, ...home, formFactor: 'tablet' }), true)
    assert.equal(isNativeFinanceRoute('/finance/live?entityId=uk', { ...ios, ...home }), true)
    assert.equal(isAndroidNativePage('/finance/live?entityId=uk', { ...android, ...home }), true)
    for (const [address, section] of [
      ['/finance/live/month-end?month=2026-11', 'monthEnd'],
      ['/finance/live/general-ledger/sources?kind=native_refund', 'ledger'],
      ['/admin/finance?section=ledger&add=account', 'ledger'],
    ] as const) {
      assert.equal(isNativeFinanceRoute(address, { ...ios, nativeFinance: [section] }), true)
      assert.equal(isAndroidNativePage(address, { ...android, nativeFinance: [section] }), true)
      assert.equal(isNativeFinanceRoute(address, ios), false)
      assert.equal(isAndroidNativePage(address, android), false)
    }
    const pathname = '/finance/live/cash/receipts'
    const address = pathname + '?tab=review&page=2'
    assert.equal(nativeStackScopeOf(pathname), 'finance')
    assert.equal(nativeStackForm(ios, 'finance'), 'phone')
    assert.equal(nativeStackForm({ ...ios, formFactor: 'ipad' }, 'finance'), 'pad')
    assert.equal(isNativeFinanceRoute(address, ios), true)
    assert.equal(isAndroidNativePage(address, android), true)
    assert.equal(isAndroidNativePage(address, { ...android, formFactor: 'tablet' }), true)
    for (const change of [{ nativeFinance: undefined }, { nativeFinance: ['receipts'] },
      { chatApiOrigin: 'https://other.example' }, { app: 'family' }]) {
      assert.equal(isNativeFinanceRoute(address, { ...ios, ...change }), false)
      assert.equal(isAndroidNativePage(address, { ...android, ...change }), false)
    }
    const location = { pathname, search: '?tab=review&page=2', hash: '' }
    for (const shell of [ios, android]) {
      assert.equal(canPresentNativeChatLocation(pathname, location, 'PUSH', null, shell), true)
      assert.equal(canPresentNativeChatLocation(pathname, { ...location, state: { interfaceChatPresenter: 'web' } },
        'PUSH', null, shell), false)
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
