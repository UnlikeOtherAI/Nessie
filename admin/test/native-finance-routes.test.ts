import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { generatePath } from 'react-router-dom'
import { NATIVE_FINANCE_SECTIONS } from '@nessie/screen-bar'
import { createFinanceRoutes } from '../src/router-finance-routes'
import { financeSettingsPath, financeSettingsTabs } from '../src/navigation/finance-settings-paths'
import { isAndroidNativePage, isNativeFinanceRoute, nativeStackForm } from '../src/lib/native-shell'
import { deriveNavigationLayout } from '../src/navigation/layout'
import { nativeStackScopeOf } from '../src/navigation/native-stack'
import { canPresentNativeChatLocation } from '../src/layouts/admin-shell/native-chat-location'

test('every web Finance route and settings tab opens on both installed apps', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const origin = 'https://app.example'
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin } } })
  try {
    const info = { app: 'nessie', chatApiOrigin: origin, formFactor: 'phone', nativeFinance: [...NATIVE_FINANCE_SECTIONS] }
    const ios = { ...info, platform: 'ios', nativeClients: ['inbox'] }
    const android = { ...info, platform: 'android', androidPages: 2 as const }
    const id = '75b2e2fe-30d3-4231-8d9c-9effa94b0788'
    const routes = createFinanceRoutes(() => createElement('div'))
    const addresses = financeSettingsTabs.map(tab => financeSettingsPath(tab))
    for (const { path } of routes) {
      assert.ok(path)
      if (path === '/finance/live/*') continue
      const params: Record<string, string> = {
        provider: 'deepcrm', ledgerArea: 'accounts', cashArea: 'accounts',
        cashAction: path.includes(':cashRecordId') ? 'renameAccount' : 'account',
      }
      for (const part of path.split('/')) if (part.startsWith(':')) params[part.slice(1)] ??= id
      addresses.push(generatePath(path, params))
    }
    for (const address of addresses) {
      const url = new URL(address, origin)
      assert.equal(nativeStackScopeOf(url.pathname), 'finance', address)
      url.searchParams.set('entityId', id)
      const scoped = url.pathname + url.search
      for (const shell of [ios, android]) {
        assert.equal(canPresentNativeChatLocation(url.pathname, url, 'PUSH', null, shell), true, scoped)
      }
      assert.equal(isNativeFinanceRoute(scoped, ios), true, scoped)
      assert.equal(isAndroidNativePage(scoped, android), true, scoped)
      assert.equal(isNativeFinanceRoute(scoped + '&entityId=other', ios), false, scoped)
      assert.equal(isAndroidNativePage(scoped + '&entityId=other', android), false, scoped)
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('Finance requires the installed capability, the work app and the selected API', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const origin = 'https://app.example'
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { origin } } })
  try {
    const info = { app: 'nessie', chatApiOrigin: origin, formFactor: 'phone', nativeFinance: ['expenseReview'] }
    const ios = { ...info, platform: 'ios', nativeClients: ['inbox'] }
    const android = { ...info, platform: 'android', androidPages: 2 as const }
    const home = { nativeFinance: ['home'] }
    const menu = { nativeFinance: ['menu'] }
    const landscape = { ...ios, ...menu, formFactor: 'large-phone-landscape' }
    assert.equal(nativeStackForm(landscape, 'clients'), 'phone-split')
    assert.equal(nativeStackForm(landscape, 'finance'), 'phone')
    const scope = nativeStackScopeOf('/finance')
    assert.equal(deriveNavigationLayout({
      narrow: false, tabletMin: false, reactNativeWebView: true, largePhoneLandscape: true,
      nativePhoneStack: nativeStackForm(landscape, scope) === 'phone',
    }), 'single')
    assert.equal(isNativeFinanceRoute('/finance', landscape), true)
    assert.equal(isNativeFinanceRoute('/finance/live', { ...landscape, ...home }), true)
    assert.equal(isNativeFinanceRoute('/finance?entityId=uk', { ...ios, ...menu }), true)
    assert.equal(isAndroidNativePage('/finance?entityId=uk', { ...android, ...menu }), true)
    assert.equal(isNativeFinanceRoute('/finance/live', { ...ios, ...menu }), false)
    assert.equal(isAndroidNativePage('/finance/live', { ...android, ...menu }), false)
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
      ['/finance/live/clients?role=person', 'customers'],
      ['/finance/live/invoices?tab=drafts', 'drafts'],
      ['/finance/live/drafts?limit=50', 'drafts'],
      ['/admin/finance', 'banks'],
      ['/admin/finance?bankReturn=75b2e2fe-30d3-4231-8d9c-9effa94b0788', 'banks'],
      ['/admin/finance?section=labels', 'labels'],
      ['/admin/finance?section=reporting', 'reporting'],
      ['/finance/live/cash/reconciliation/import?tab=unmatched', 'bank'],
      ['/finance/live/cash/suppliers/bills?since=2026-11-01', 'payables'],
      ['/finance/live/cash/schedules?search=Rail', 'cashPlans'],
      ['/finance/live/cash/receipts/edit/receipt', 'bookReceipt'],
      ['/finance/live/cash/reports?view=accounting', 'reports'],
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
