import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { canPresentNativeChatLocation } from '../src/layouts/admin-shell/native-chat-location'
import {
  isAndroidNativePage, nativeDevSections, nativeStackForm, supportsNativeChat, supportsNativeDevStack,
} from '../src/lib/native-shell'
import {
  NATIVE_DEV_ROUTES, NATIVE_DEV_SECTIONS, isNativeDevRoute, nativeDevQueryAllowed, nativeDevSectionOf,
  replacesNativeDevLocation,
} from '../src/navigation/native-dev-routes'
import { nativeStackScopeOf } from '../src/navigation/native-stack'

const id = '46b2934f-1352-4474-9c10-4342d986b151'
const swift = readFileSync(
  join(import.meta.dirname, '../../mobile/modules/nessie-chat/ios/DevRoute.swift'), 'utf8',
)

const withWindow = (run: () => void): void => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: { location: { origin: 'https://app.example' } },
  })
  try { run() } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

test('every Dev address belongs to the screen that draws it', () => {
  const cases: Array<[string, string | null]> = [
    ['/dev/work', 'work'],
    [`/dev/work/${id}`, 'ticket'],
    [`/dev/work/${id}/sessions/${id}`, 'sessionLog'],
    ['/dev/machines', 'machines'],
    [`/dev/computers/${id}`, 'machine'],
    [`/dev/computers/${id}?view=availability`, 'machine'],
    ['/dev', 'menu'],
    ['/dev/failing-ci', 'failingCI'],
    ['/dev/builderella', 'fleetDashboard'],
    ['/dev/model-preferences', 'models'],
    ['/dev/deeptest', 'deepTest'], ['/dev/deeptest/agreement', 'deepAgreement'],
    [`/dev/${id}/${id}`, 'session'],
    [`/dev/work/${id}/sessions`, null],
    ['/comms/inbox', null],
  ]
  for (const [path, section] of cases) assert.equal(nativeDevSectionOf(path, false), section, path)
  // Beside a list column the root is the Work page, and the app draws it.
  assert.equal(nativeDevSectionOf('/dev', true), 'work')
  assert.equal(nativeDevSectionOf('/dev/failing-ci', true), 'failingCI')
})

test('the page and the iOS build use the same screen names and addresses', () => {
  const body = swift.match(/enum DevSection[^]*?\n}/)?.[0] ?? ''
  // iOS has no screen of its own for the menu: `MenuColumnView` draws the one the page publishes.
  assert.deepEqual([...body.matchAll(/^\s*case (\w+)$/gm)].map(match => match[1]),
    NATIVE_DEV_SECTIONS.filter(section => section !== 'menu'))
  const patterns = [...swift.matchAll(/\(\.(\w+), "(\/[^"]+)"\)/g)]
    .map(match => ({ section: match[1]!, path: match[2]! }))
  for (const { section, pattern } of NATIVE_DEV_ROUTES) {
    if (section === 'menu') continue
    assert.ok(patterns.some(swiftRoute => swiftRoute.section === section
      && pattern.test(swiftRoute.path.replace(/:\w+/g, id))), `iOS has the address of ${section}`)
  }
  // Dev's routes are declared in their own module, which `router.tsx` spreads into the route table.
  const router = readFileSync(join(import.meta.dirname, '../src/router-dev-routes.tsx'), 'utf8')
  for (const { section, path } of patterns) {
    // The app's `:name` segments are the router's own, so an address the router drops cannot stay native.
    assert.equal(nativeDevSectionOf(path.replace(/:\w+/g, id), true), section, path)
    const routed = path.replace(/:task\b/, ':taskId').replace(/:session\b/, ':sessionId').replace(/:machine\b/, ':executorId')
      .replace(/:finding\b/, ':findingId')
    assert.ok(router.includes(`path: '${routed}'`), `${routed} is a route`)
  }
})

test('the app draws only the tabs it has; the rest of a page stays on the page', () => {
  const location = (search: string) => ({ pathname: '', search, hash: '' })
  const presents = (path: string, search = '') =>
    canPresentNativeChatLocation(path, { ...location(search), pathname: path }, 'PUSH', null)
  for (const [path, search] of [
    ['/dev/work', ''], ['/dev/work', '?view=done'], ['/dev/work', '?view=open'], [`/dev/work/${id}`, ''],
    [`/dev/work/${id}/sessions/${id}`, ''], ['/dev/machines', ''], ['/dev/machines', '?view=capacity'],
    [`/dev/computers/${id}`, '?view=availability'],
    [`/dev/computers/${id}`, ''], [`/dev/computers/${id}`, '?view=monitor'], [`/dev/computers/${id}`, '?view=sessions'],
    ['/dev/machines', '?view=builds'], ['/dev/builds/job_00000000000000000000000000000001', ''],
    ['/dev/machines', '?view=monitor'], ['/dev/work', '?source=codex'], ['/dev/failing-ci', ''],
    ['/dev/builderella', '?fleet=flt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'],
    ['/dev/deeptest', ''], ['/dev/deeptest', '?access=identity'], ['/dev/deeptest/agreement', ''],
    ['/dev/builderella', ''], ['/dev/model-preferences', ''],
  ] as const) assert.equal(presents(path, search), true, path + search)
  for (const [path, search] of [
    ['/dev/deeptest', '?kyc=return'], ['/dev/deeptest/agreement', '?sign=1'],
    ['/dev/builderella', '?fleet=flt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&fleet=x'],
    ['/dev/builderella', '?fleet=example'], ['/dev/work', '?view=other'], ['/dev/work', '?view=done&x=1'],
    [`/dev/work/${id}`, '?x=1'], [`/dev/work/${id}/sessions/${id}`, '?before=1'],
    [`/dev/computers/${id}`, '?view=availability&view=monitor'],
  ] as const) assert.equal(presents(path, search), false, path + search)
  assert.equal(nativeDevQueryAllowed('machine', ''), true)
  assert.equal(nativeDevQueryAllowed('session', '?source=unknown'), false)
  assert.equal(isNativeDevRoute('/dev/machines?view=builds', new Set(['machines'])), false)
})

test('fleet detail and DeepTest only open in shells that support them', () => withWindow(() => {
  const base = { app: 'nessie', platform: 'android', androidPages: 2, chatApiOrigin: 'https://app.example',
    formFactor: 'phone' } as const
  const previous = { ...base, nativeDev: ['session', 'fleets'] }
  const current = { ...base, nativeDev: [...NATIVE_DEV_SECTIONS] }
  const legacy = new Set(previous.nativeDev)
  assert.equal(isNativeDevRoute('/dev/builderella', legacy), true)
  assert.equal(isAndroidNativePage('/dev/builderella', previous), true)
  for (const route of ['/dev/builderella?fleet=flt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    '/dev/deeptest', '/dev/deeptest/agreement']) {
    assert.equal(isNativeDevRoute(route, legacy), false)
    assert.equal(isAndroidNativePage(route, previous), false)
    assert.equal(isAndroidNativePage(route, current), true)
  }
  assert.equal(isAndroidNativePage('/dev/deeptest?access=identity', current), true)
  assert.equal(isAndroidNativePage('/dev/deeptest?access=other', current), false)
}))

test('a screen changing its own tab replaces the entry; a link elsewhere is a push', () => {
  assert.equal(replacesNativeDevLocation(`/dev/computers/${id}`, `/dev/computers/${id}?view=monitor`), true)
  assert.equal(replacesNativeDevLocation('/dev/machines', '/dev/machines?view=monitor'), true)
  assert.equal(replacesNativeDevLocation('/dev/machines', '/dev/machines?view=builds'), true)
  assert.equal(replacesNativeDevLocation('/dev/machines', `/dev/computers/${id}?view=availability`), false)
  assert.equal(replacesNativeDevLocation('/dev/failing-ci', '/dev/failing-ci?x=1'), false)
})

test('a regular iOS build hands Dev over on an upright phone and an iPad, on the signed-in API only', () => withWindow(() => {
  const shell = { app: 'nessie', platform: 'ios', chatApiOrigin: 'https://app.example', formFactor: 'phone',
    nativeClients: ['inbox'], nativeDev: ['work', 'ticket', 'machines'] }
  assert.equal(supportsNativeChat(shell), false)
  assert.equal(supportsNativeDevStack(shell), true)
  // On an iPad the first detail is the Work page, so the root is the app's there and the menu's on a phone.
  Object.assign(window, { __nessieNativeShell: { ...shell, formFactor: 'ipad' } })
  assert.equal(isNativeDevRoute('/dev', new Set(['work'])), true)
  Object.assign(window, { __nessieNativeShell: shell })
  assert.equal(isNativeDevRoute('/dev', new Set(['work'])), false)
  assert.deepEqual(nativeDevSections(shell), new Set(shell.nativeDev))
  // A build that advertises its own Dev menu gets the published one too, like every other section's.
  const withMenu = { ...shell, nativeDev: ['menu', ...shell.nativeDev] }
  assert.deepEqual(nativeDevSections(withMenu), new Set(shell.nativeDev))
  assert.equal(isNativeDevRoute('/dev', nativeDevSections(withMenu)), false)
  assert.equal(nativeStackForm(shell, 'dev'), 'phone')
  assert.equal(nativeStackForm({ ...shell, formFactor: 'ipad' }, 'dev'), 'pad')
  // Only what the build advertises is the app's; the rest of Dev is a page in the same stack.
  assert.equal(isNativeDevRoute('/dev/work', nativeDevSections(shell)), true)
  assert.equal(isNativeDevRoute(`/dev/computers/${id}`, nativeDevSections(shell)), false)
  for (const route of ['/dev', '/dev/work', `/dev/work/${id}`, '/dev/machines', '/dev/failing-ci', `/dev/${id}/${id}`]) {
    assert.equal(nativeStackScopeOf(route, new Set(shell.nativeClients)), 'dev', route)
  }
  assert.equal(nativeStackScopeOf('/admin/computers', new Set(shell.nativeClients)), 'admin')
  assert.equal(nativeStackScopeOf('/channels', new Set(shell.nativeClients)), false)
  assert.equal(nativeStackScopeOf('/comms/inbox', new Set(shell.nativeClients)), 'clients')
  assert.equal(nativeStackScopeOf('/projects', new Set(shell.nativeClients)), 'projects')
  // A turned phone keeps Clients beside its list and shows Dev on the page.
  const landscape = { ...shell, formFactor: 'large-phone-landscape' }
  assert.equal(nativeStackForm(landscape, 'clients'), 'phone-split')
  assert.equal(nativeStackForm(landscape, 'dev'), null)
  assert.deepEqual(nativeDevSections(landscape), new Set())
  for (const change of [{ chatApiOrigin: 'https://other.example' }, { nativeDev: [] }, { nativeDev: undefined },
    { nativeClients: [] }, { platform: 'android' }, { app: 'family' }, { formFactor: 'tablet' }]) {
    assert.deepEqual(nativeDevSections({ ...shell, ...change }), new Set(), JSON.stringify(change))
    assert.equal(nativeStackForm({ ...shell, ...change }, 'dev'), null, JSON.stringify(change))
  }
  // An Android phone has no stack: it draws Dev over the page, and only in the chat preview.
  const android = { app: 'nessie', platform: 'android', chatApiOrigin: 'https://app.example', formFactor: 'phone',
    chatPreview: 2 as const, nativeDev: ['work', 'machine'] }
  assert.deepEqual(nativeDevSections(android), new Set(android.nativeDev))
  assert.equal(nativeStackForm(android, 'dev'), null)
  assert.equal(isNativeDevRoute('/dev/work', nativeDevSections(android)), true)
  for (const change of [{ chatPreview: undefined }, { formFactor: 'tablet' }, { chatApiOrigin: 'https://other.example' },
    { app: 'family' }]) {
    assert.deepEqual(nativeDevSections({ ...android, ...change }), new Set(), JSON.stringify(change))
  }
  // A build from before Dev was native keeps every Dev page on the web, in or out of Clients.
  const older = { ...shell, nativeDev: undefined }
  assert.equal(nativeStackForm(older, 'clients'), 'phone')
  assert.equal(isNativeDevRoute('/dev/work', nativeDevSections(older)), false)
}))
