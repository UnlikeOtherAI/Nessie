import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { isCreditRefusalMessage } from '../src/facades/billing/message-notice.js'
import { dispatchExternalAuthorizationUrl } from '../src/lib/open-external-url.js'
import { NATIVE_APP_FOREGROUND_EVENT, subscribeToAppForeground } from '../src/lib/native-app-foreground.js'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'
import {
  clearBillingPurchaseId, readBillingPurchaseId, rememberBillingPurchaseId,
} from '../src/lib/billing-return-state.js'
import {
  billingReturnPath, clearBillingReturn, readBillingReturn, rememberBillingReturn,
} from '../src/navigation/billing-return.js'

test('only typed credit refusal metadata offers commercial recovery', () => {
  assert.equal(isCreditRefusalMessage({ orchestrationNotice: { kind: 'credits_exhausted' } }), true)
  for (const metadata of [undefined, {}, { content: 'credits exhausted' },
    { orchestrationNotice: { kind: 'budget_blocked' } }, { orchestrationNotice: [] },
    { orchestrationNotice: { kind: 'decision_unavailable' } }]) {
    assert.equal(isCreditRefusalMessage(metadata), false)
  }
})

test('hosted payment opens outside the mobile WebView using the existing consent bridge', async () => {
  const posted: string[] = []
  const url = 'https://checkout.stripe.com/c/pay/cs_test_synthetic'
  assert.equal(await dispatchExternalAuthorizationUrl(url, {
    isDesktop: () => false, isMobile: () => true,
    openDesktopUrl: async () => { assert.fail('mobile cannot use Tauri') },
    postMobileMessage: (message) => posted.push(message),
  }), 'mobile')
  assert.deepEqual(posted.map((message) => JSON.parse(message)), [{
    type: 'nessie:connector-authorization', authorizationUrl: url,
  }])
})

test('desktop opener rejection reaches the payment mutation instead of navigating the WebView', async () => {
  await assert.rejects(dispatchExternalAuthorizationUrl('https://billing.stripe.com/p/session/test', {
    isDesktop: () => true, isMobile: () => false,
    openDesktopUrl: async () => { throw new Error('opener unavailable') },
    postMobileMessage: () => assert.fail('desktop cannot use mobile bridge'),
  }), /opener unavailable/)
})

test('foreground subscription ignores hidden and inactive signals and fully unsubscribes', (t) => {
  const dom = new JSDOM()
  t.after(() => dom.window.close())
  const { CustomEvent, Event, EventTarget } = dom.window
  const windowTarget = new EventTarget()
  const documentTarget = Object.assign(new EventTarget(), { visibilityState: 'hidden' })
  let calls = 0
  const unsubscribe = subscribeToAppForeground(() => { calls += 1 }, {
    window: windowTarget, document: documentTarget,
  })
  windowTarget.dispatchEvent(new Event('focus'))
  windowTarget.dispatchEvent(new CustomEvent(NATIVE_APP_FOREGROUND_EVENT, { detail: false }))
  assert.equal(calls, 0)
  documentTarget.visibilityState = 'visible'
  documentTarget.dispatchEvent(new Event('visibilitychange'))
  windowTarget.dispatchEvent(new CustomEvent(NATIVE_APP_FOREGROUND_EVENT, { detail: true }))
  assert.equal(calls, 2)
  unsubscribe()
  windowTarget.dispatchEvent(new Event('focus'))
  documentTarget.dispatchEvent(new Event('visibilitychange'))
  windowTarget.dispatchEvent(new CustomEvent(NATIVE_APP_FOREGROUND_EVENT, { detail: true }))
  assert.equal(calls, 2)
})

test('payment return accepts screens, never external URLs or action intents', () => {
  assert.equal(billingReturnPath('/admin/agents/new'), '/admin/agents/new')
  for (const path of ['https://evil.example', '//evil.example', '/\\evil.example',
    '/admin/agents/new?launch=run', '/admin/agents/new#action', '/admin/billing', '/settings/usage', '/not-a-screen']) {
    assert.equal(billingReturnPath(path), null)
  }
})

test('payment return survives reload in the same scope but never crosses account or team', () => {
  const dom = new JSDOM('', { url: 'https://app.example/' })
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: dom.window.sessionStorage })
  const identity = { apiOrigin: 'https://api.example', organizationId: 'org', teamId: 'one', userId: 'alice' }
  try {
    activateTeamContent(identity)
    rememberBillingReturn('/admin/agents/new')
    assert.equal(readBillingReturn(), '/admin/agents/new')
    activateTeamContent({ ...identity, teamId: 'two' })
    assert.equal(readBillingReturn(), null)
    activateTeamContent({ ...identity, userId: 'bob' })
    assert.equal(readBillingReturn(), null)
    activateTeamContent(identity)
    assert.equal(readBillingReturn(), '/admin/agents/new')
    clearBillingReturn()
    assert.equal(readBillingReturn(), null)
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
    dom.window.close()
  }
})

test('only an opaque purchase reference survives in its existing scoped return record', () => {
  const dom = new JSDOM('', { url: 'https://app.example/' })
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: dom.window.sessionStorage })
  const identity = { apiOrigin: 'https://api.example', organizationId: 'org', teamId: 'one', userId: 'alice' }
  try {
    activateTeamContent(identity)
    rememberBillingReturn('/admin/agents/new')
    rememberBillingPurchaseId('opaque-uoa-purchase-123')
    assert.equal(readBillingPurchaseId(), 'opaque-uoa-purchase-123')
    assert.equal(readBillingReturn(), '/admin/agents/new')
    const saved = JSON.parse(dom.window.sessionStorage.getItem('nessie.content.v1:'
      + `${encodeURIComponent(JSON.stringify(['https://api.example', 'alice', 'org', 'one']))}:billing:return`) ?? '{}')
    assert.deepEqual(Object.keys(saved).sort(), ['expiresAt', 'path', 'purchaseId'])
    assert.equal(saved.purchaseId, 'opaque-uoa-purchase-123')
    assert.equal(JSON.stringify(saved).includes('amount'), false)

    activateTeamContent({ ...identity, teamId: 'two' })
    assert.equal(readBillingPurchaseId(), null)
    activateTeamContent(identity)
    assert.equal(readBillingPurchaseId(), 'opaque-uoa-purchase-123')
    rememberBillingPurchaseId(null)
    assert.equal(readBillingPurchaseId(), null, 'a later non-credit hosted action clears the old reference')
    assert.equal(readBillingReturn(), '/admin/agents/new', 'the original in-app doorway is retained')
    rememberBillingPurchaseId('opaque-uoa-purchase-123')
    clearBillingPurchaseId()
    assert.equal(readBillingPurchaseId(), null)
    assert.equal(readBillingReturn(), '/admin/agents/new')
    rememberBillingPurchaseId('opaque-uoa-purchase-123')
    clearBillingReturn()
    assert.equal(readBillingReturn(), null)
    assert.equal(readBillingPurchaseId(), 'opaque-uoa-purchase-123',
      'clearing the in-app return path retains the purchase for a later explicit check')
    clearBillingPurchaseId()
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
    dom.window.close()
  }
})
