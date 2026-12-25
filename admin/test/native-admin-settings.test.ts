import assert from 'node:assert/strict'
import test from 'node:test'
import {
  NATIVE_ADMIN_PAGES, forwardedAdminAddress, isComposePage, nativeAdminPage, presentedAdminAddress,
} from '@nessie/screen-bar'
import { SETTINGS_NAV } from '../src/layouts/admin-shell/settings-nav-items'
import { canPresentNativeChatLocation } from '../src/layouts/admin-shell/native-chat-location'
import { isAndroidNativePage, isNativeAdminRoute, type NativeShellInfo } from '../src/lib/native-shell'

const id = '10101010-1111-4000-8000-010101010101'
const settingsKeys = Object.keys(NATIVE_ADMIN_PAGES).filter(key => key.startsWith('settings'))

const inShell = (run: () => void) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: { location: { origin: 'https://app.example' } },
  })
  try { run() } finally {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

test('every page of Your settings has a native screen', () => {
  for (const { path } of SETTINGS_NAV) {
    assert.ok(nativeAdminPage(path), path)
    assert.ok(isComposePage(path), path)
  }
  for (const [address, page] of [
    ['/settings/status/' + id, 'settingsStatus'],
    ['/settings/google/' + id, undefined],
    ['/settings/google/comms:' + id, 'settingsGoogleAccount'],
    ['/settings/accounts/mailbox%3A' + id + '?reviewChannel=team', 'settingsAccount'],
    ['/settings/accounts?tab=ai', 'settingsAccounts'],
    ['/settings/accounts?connected=slack', 'settingsAccounts'],
    ['/settings/accounts?tab=other', undefined],
    ['/settings/security?tab=programs', 'settingsSecurity'],
    ['/settings/security/programs/' + id, 'settingsProgram'],
    ['/settings/computers?create=1', 'settingsComputers'],
    ['/settings/apps/' + id, 'settingsConnectApp'],
    ['/settings/apps/t3-code', 'settingsConnectApp'],
    ['/settings/apps/t3-code?tab=connect', undefined],
    ['/settings/apps', undefined],
    ['/settings/appearance?tab=portraits', 'settingsAppearance'],
    ['/settings/google?reviewChannel=team', 'settingsGoogle'],
    ['/settings/google?reviewChannel=team&connected=google', 'settingsGoogle'],
    ['/settings/google?reviewChannel=other', undefined],
    ['/settings', undefined],
    ['/settings/other', undefined],
  ] as const) assert.equal(nativeAdminPage(address), page, address)
})

test('an address an installed app already knows is judged as it was', () => {
  assert.equal(nativeAdminPage('/admin/personal/google?reviewChannel=team'), undefined)
  assert.equal(nativeAdminPage('/admin/automations/triggers/' + id + '#machine-access'), undefined)
})

test('an app built before Your settings was native keeps it on the page', () => inShell(() => {
  const older: NativeShellInfo = { app: 'nessie', platform: 'android', androidPages: 2, formFactor: 'phone',
    chatApiOrigin: 'https://app.example',
    nativeAdmin: Object.keys(NATIVE_ADMIN_PAGES).filter(key => !settingsKeys.includes(key)) }
  const current = { ...older, nativeAdmin: Object.keys(NATIVE_ADMIN_PAGES) }
  for (const pathname of ['/settings/profile', '/settings/security']) {
    const location = { pathname, search: '', hash: '' }
    for (const [shell, native] of [[older, false], [current, true]] as const) {
      assert.equal(isNativeAdminRoute(pathname, shell), native)
      assert.equal(isAndroidNativePage(pathname, shell), native)
      assert.equal(canPresentNativeChatLocation(pathname, location, 'PUSH', null, shell), native)
    }
  }
}))

test('a stack never holds what opens something once', () => {
  for (const [address, presented] of [
    ['/settings/security?authorize=one&approvalOrg=a&approvalTeam=b&browser=1', '/settings/security'],
    ['/admin/security?tab=programs&code=ABCD', '/admin/security?tab=programs'],
    ['/settings/computers?create=team&code=12345678', '/settings/computers?create=team'],
    ['/admin/computers?accessChange=' + id + '#confirmationToken=secret', '/admin/computers?accessChange=' + id],
    ['/settings/profile#telephoneChallenge=' + id, '/settings/profile'],
    ['/settings/accounts?tab=ai#local-inference-host-' + id, '/settings/accounts?tab=ai'],
    ['/admin/automations/triggers/' + id + '#machine-access', '/admin/automations/triggers/' + id],
    ['/admin/agents?skillQuery=a%20b', '/admin/agents?skillQuery=a+b'],
  ] as const) {
    assert.equal(presentedAdminAddress(address), presented)
    assert.equal(presentedAdminAddress(presented), presented)
    if (!address.includes('skillQuery')) assert.ok(nativeAdminPage(presented), presented)
  }
})

test('the older addresses lead where the router sends them', () => {
  for (const [address, target] of [
    ['/settings/keys?status=revoked&scope=team', '/settings/security?status=revoked&tab=keys'],
    ['/admin/personal/keys', '/admin/security?tab=keys'],
    ['/admin/keys', '/admin/security?tab=keys'],
    ['/admin/personal/security?tab=devices', '/admin/security?tab=devices'],
    ['/settings/usage', '/admin/billing'],
    ['/admin/personal/usage', '/admin/billing'],
    ['/settings/hubspot?team=' + id, '/admin/apps'],
    ['/settings/security', null],
    ['/admin/personal/security/programs/' + id, null],
  ] as const) {
    assert.equal(forwardedAdminAddress(address), target, address)
    if (target) assert.ok(nativeAdminPage(target), target)
  }
})
