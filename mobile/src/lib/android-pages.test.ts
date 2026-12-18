import assert from 'node:assert/strict'
import test from 'node:test'
import { isAndroidPage, launchDestination, launchPaths } from './android-pages'
import { nativeShellInfoScript, type NativeShellInfo } from './native-shell'

test('each shortcut has an owner and a cold start can never replay a private destination', () => {
  for (const path of launchPaths) {
    if (path !== '/channels') assert.equal(isAndroidPage(path), true, path)
    assert.equal(launchDestination('/channels', null, path), path === '/channels' ? null : path)
    for (const route of ['/login', '/bootstrap', '/settings', null]) {
      assert.equal(launchDestination(route, null, path), null)
    }
    assert.equal(launchDestination('/channels', '/from-push', path), null)
  }
  assert.equal(launchDestination('/channels', null, '/comms/tasks/old-team'), null)
})

test('Android only takes the precise routes and query states drawn by Compose', () => {
  for (const path of ['/alerts?unread=true', '/channels/inbox/unread?section=shared',
    '/channels/inbox/direct', '/channels/inbox/threads', '/channels/inbox/projects/one',
    '/comms/tasks/new?provider=deepcrm', '/comms/tasks/890df18a-a83f-46d6-8718-e03c7cb45702?action=cancel']) {
    assert.ok(isAndroidPage(path), path)
  }
  for (const path of ['/threads?research=new', '/alerts?cursor=123', '/alerts#here', '/channels/inbox/mail',
    '/channels/inbox/unread?channelId=123', '/unread-messages?channelId=123', '//alerts',
    '/comms/tasks/../settings', '/comms/tasks/%2f', '/comms/tasks/other', '/comms/tasks/new/extra']) {
    assert.equal(isAndroidPage(path), false, path)
  }
})

test('regular Android pages never imply preview or stack support and require the installed API', () => {
  const advertised = (extra: Partial<NativeShellInfo>) => {
    const window: Record<string, unknown> = {}
    const base = { app: 'nessie', platform: 'android', androidPages: true, formFactor: 'phone', appIcon: null,
      chatApiOrigin: 'https://api.example', ...extra } as NativeShellInfo
    new Function('window', nativeShellInfoScript(base))(window)
    return window.__nessieNativeShell as Record<string, unknown>
  }
  assert.equal(advertised({}).androidPages, 1)
  for (const key of ['chatPreview', 'nativeStack', 'nativeClients']) assert.equal(key in advertised({}), false)
  for (const extra of [{ app: 'family' }, { platform: 'ios' }, { formFactor: 'tablet' as const },
    { chatApiOrigin: undefined }, { androidPages: false }]) assert.equal(advertised(extra).androidPages, undefined)
})
