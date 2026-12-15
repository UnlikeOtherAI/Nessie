import assert from 'node:assert/strict'
import test from 'node:test'
import {
  nativeBackScript,
  nativeHardwareBackScript,
  nativeSelectTabScript,
  shouldConsumeNativeBack,
  shouldInstallNativeBackHandler,
} from './native-phone-navigation'

test('rapid taps before the router mounts deliver only the latest tab in the same document', () => {
  const calls: string[] = []
  const window: { __nessieSelectTab?: (path: string) => void; location: { href: string } } = { location: { href: '/' } }
  const timers = new Map<number, () => void>()
  let next = 0
  const run = (path: string) => new Function('window', 'setTimeout', 'clearTimeout', nativeSelectTabScript(path))(
    window, (fn: () => void) => { timers.set(++next, fn); return next }, (id: number) => timers.delete(id))
  run('/knowledge-base')
  run('/projects')
  window.__nessieSelectTab = path => calls.push(path)
  for (const deliver of timers.values()) deliver()
  assert.deepEqual(calls, ['/projects'])
  assert.equal(window.location.href, '/')
  run('/finance')
  assert.deepEqual(calls, ['/projects', '/finance'])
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
