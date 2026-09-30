import assert from 'node:assert/strict'
import test from 'node:test'
import {
  nativeBackScript,
  nativeHardwareBackScript,
  nativeSelectTabScript,
  shouldConsumeNativeBack,
  shouldInstallNativeBackHandler,
} from './native-phone-navigation'

// The native tab bar drives the admin's shared select/reselect ledger when the
// phone bridge is mounted, and degrades step by step when it is not: first the
// generic __nessieNavigate push, then a plain location change — an early tap
// can never become a silent no-op.
test('nativeSelectTabScript prefers the bridge callback, then __nessieNavigate, then location', () => {
  const calls: Array<{ args: unknown[]; fn: string }> = []
  const window: Record<string, unknown> = {
    __nessieSelectTab: (...args: unknown[]) => calls.push({ args, fn: '__nessieSelectTab' }),
    __nessieNavigate: (...args: unknown[]) => calls.push({ args, fn: '__nessieNavigate' }),
    location: { href: '' },
  }
  const run = (script: string): void => {
    void new Function('window', `with (window) { ${script} }`)(window)
  }

  run(nativeSelectTabScript('/projects'))
  assert.deepEqual(calls, [{ args: ['/projects'], fn: '__nessieSelectTab' }])

  delete window.__nessieSelectTab
  run(nativeSelectTabScript('/knowledge-base'))
  assert.deepEqual(calls[1], { args: ['/knowledge-base'], fn: '__nessieNavigate' })

  delete window.__nessieNavigate
  run(nativeSelectTabScript('/search'))
  assert.equal((window.location as { href: string }).href, '/search')
})

test('nativeSelectTabScript quotes the path safely', () => {
  const script = nativeSelectTabScript('/channels/";alert(1);//')
  assert.ok(!script.includes('alert(1);// :'))
  const window: Record<string, unknown> = {
    __nessieSelectTab: () => undefined,
    location: { href: '' },
  }
  void new Function('window', `with (window) { ${script} }`)(window)
})

test('nativeBackScript is a no-op until the bridge publishes __nessieNativeBack', () => {
  const calls: string[] = []
  const window: Record<string, unknown> = {}
  void new Function('window', `with (window) { ${nativeBackScript()} }`)(window)
  window.__nessieNativeBack = () => calls.push('back')
  void new Function('window', `with (window) { ${nativeBackScript()} }`)(window)
  assert.deepEqual(calls, ['back'])
})

// Android hardware Back: consumed only while the admin's latest report says
// the current route has an in-app parent; at tab roots the key falls through
// (handler returns false) so the platform default applies.
test('shouldConsumeNativeBack mirrors the admin back-state exactly', () => {
  assert.equal(shouldConsumeNativeBack(true), true)
  assert.equal(shouldConsumeNativeBack(false), false)
})

// An Android tablet must get the hardware Back listener exactly like an
// Android phone — it is not tied to the iOS-only back/forward WebView gesture
// prop, which happens to read `true` past the tablet breakpoint on Android
// too even though it has no effect there. iOS never installs the listener.
test('shouldInstallNativeBackHandler installs on every Android form factor, including tablets', () => {
  assert.equal(shouldInstallNativeBackHandler(true), true) // Android phone AND Android tablet alike
  assert.equal(shouldInstallNativeBackHandler(false), false) // iOS (phone, iPad, large-phone landscape)
})

test('hardware Back dismisses a web menu before navigation on roots and details', () => {
  const calls: string[] = []
  const window = { __nessieCloseTransientMenus: () => calls.push('close'), __nessieNativeBack: () => calls.push('back') }
  for (const depth of [false, true]) {
    void new Function('window', nativeHardwareBackScript(depth, true)!)(window)
  }
  void new Function('window', nativeHardwareBackScript(true, false)!)(window)
  assert.equal(nativeHardwareBackScript(false, false), null)
  assert.deepEqual(calls, ['close', 'close', 'back'])
})
