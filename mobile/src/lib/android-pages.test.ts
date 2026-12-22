import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  addressMatchesTab, AndroidAdmissions, androidLaunchFallback, androidLaunchTimeout, androidMountTimedOut,
  androidPageColumns, androidPageTab, isAndroidPage, isComposePage, launchDestination, launchPaths, launchTab,
  recordNativeDestination, returningCreation, returningMenu, returningSection, returningTab,
} from './android-pages'
import { nativeShellInfoScript, type NativeShellInfo } from './native-shell'

test('a late cached menu starts one native restore while a live page keeps its presentation deadline', () => {
  assert.deepEqual(androidLaunchFallback(false, true, false, false, false), { native: true, delay: 4000 })
  assert.equal(androidLaunchFallback(false, true, false, true, false), null)
  assert.equal(androidLaunchFallback(false, true, false, false, true), null)
  assert.equal(androidLaunchFallback(false, true, true, false, false), null)
  assert.equal(androidLaunchFallback(true, false, false, false, false), null)
  assert.deepEqual(androidLaunchFallback(false, false, false, false, false), { native: false, delay: 700 })
})

test('a mounted directory waits for its own read, without excusing another missing native frame', () => {
  const page = { owner: 'new', address: '/channels' }
  assert.equal(androidMountTimedOut(page, 'new', 'new'), false)
  assert.equal(androidMountTimedOut(page, 'old'), false)
  assert.equal(androidMountTimedOut(page, undefined), false)
  assert.equal(androidMountTimedOut(page, 'new'), true)
  assert.equal(androidMountTimedOut(page, 'new', 'old'), true)
  assert.equal(androidMountTimedOut({ ...page, address: '/dev' }, 'new', 'new'), true)
})

test('Channels creation menu actions reach the native forms before Admin starts', () => {
  for (const action of ['project', 'ticket', 'channel', 'message', 'channel:p-1']) {
    const path = returningCreation(action)
    assert.ok(path)
    assert.equal(returningSection(path, false), 'channels')
  }
  assert.equal(returningCreation('message'), '/channels/new')
  assert.equal(returningCreation('channel:p-1'), '/compose/channel?projectId=p-1')
  assert.equal(returningCreation('channel:p&team=other'), undefined)
  assert.equal(returningCreation('team'), undefined)
})

test('a refreshed session can open a native address without assuming a different team or hosted menu', () => {
  for (const path of ['/channels', '/channels/inbox/threads', '/alerts', '/threads', '/unread-messages']) {
    assert.equal(returningSection(path, false), 'channels')
  }
  assert.equal(returningSection('/comms/inbox', false), 'comms')
  for (const tablet of [false, true]) {
    for (const key of ['channels', 'dev', 'comms']) {
      assert.equal(returningSection(returningTab(key)!, tablet), key)
    }
    for (const path of ['/comms/inbox', '/mail', '/calendar', '/comms/tasks']) {
      assert.equal(returningSection(path, tablet), 'comms')
      assert.equal(returningMenu(path), 'comms')
    }
    assert.equal(returningSection('/dev/work?view=done', tablet), 'dev')
    assert.equal(returningSection('/dev/machines?view=builds', tablet), 'dev')
    assert.equal(returningSection('/dev/work?teamId=other', tablet), undefined)
    assert.equal(returningTab('admin'), undefined)
    assert.equal(returningMenu('/channels/inbox/all'), undefined)
  }
  for (const path of ['/compose/channel?projectId=p', '/compose/project', '/compose/ticket']) {
    assert.equal(returningSection(path, false), 'channels')
  }
  for (const path of ['/compose/clients-list', '/compose/clients-contacts', '/compose/clients-channel']) {
    assert.equal(returningSection(path, true), 'comms')
  }
  for (const path of ['/channels?team=other', '/comms/inbox?teamId=other', '/compose/project?team=other',
    '/admin/agents', '//channels', '/account-menu?team=other', '/channels/../admin']) {
    assert.equal(returningSection(path, false), undefined)
  }
  assert.equal(returningSection('/account-menu', true), 'channels')
})

test('native restoration replaces list filters, preserves detail Back and removes consumed schedule links', () => {
  const stack = ['/channels', '/comms', '/calendar?schedule=1&guest=studio']
  recordNativeDestination(stack, '/calendar')
  recordNativeDestination(stack, '/calendar?view=week')
  assert.deepEqual(stack, ['/channels', '/comms', '/calendar?view=week'])
  recordNativeDestination(stack, '/comms/tasks?status=open')
  recordNativeDestination(stack, '/comms/tasks?status=done')
  recordNativeDestination(stack, '/comms/tasks/new')
  assert.deepEqual(stack.slice(-2), ['/comms/tasks?status=done', '/comms/tasks/new'])
  recordNativeDestination(stack, '/comms/tasks?status=done')
  assert.equal(stack.at(-2), '/calendar?view=week')
  recordNativeDestination(stack, '/channels')
  recordNativeDestination(stack, '/dev/work')
  recordNativeDestination(stack, '/dev/work?view=done')
  assert.deepEqual(stack, ['/channels', '/dev/work?view=done'])
})

test('only a matching painted owner takes over from the launch menu and hosted accessibility', () => {
  const admissions = new AndroidAdmissions()
  const page = { path: '/channels', routeKey: 'route', generation: 'team', owner: 'view' }
  admissions.move({ kind: 'chat', key: page.routeKey, address: page.path, generation: page.generation })
  assert.equal(admissions.presented(undefined, null), false)
  assert.equal(admissions.presented(page, null), false)
  assert.equal(admissions.presented(page, 'other'), false)
  assert.equal(admissions.presented(page, page.owner), true)
  admissions.retire(page.owner)
  assert.equal(admissions.presented(page, page.owner), false)
  const replacement = { ...page, owner: 'view2' }
  assert.equal(admissions.presented(replacement, page.owner), false)
  admissions.retireScope(page.generation)
  assert.equal(admissions.presented(replacement, replacement.owner), false)
})

test('tablet navigation replaces the hosted rail and keeps the directory out of its own detail', () => {
  const menu = { left: 65, width: 260 }
  const single = { channelsWidth: 0, menuWidth: 0 }
  assert.deepEqual(androidPageColumns('/channels/room', 405, 325, menu), single)
  assert.deepEqual(androidPageColumns('/channels/?team=one', 1280, 325, menu), single)
  assert.deepEqual(androidPageColumns(undefined, 1280, 325, menu), single)
  assert.deepEqual(androidPageColumns('/channels/room', 1280, 325, menu), { channelsWidth: 325, menuWidth: 0 })
  assert.deepEqual(androidPageColumns('/comms/inbox', 1280, undefined, menu), { channelsWidth: 0, menuWidth: 325 })
  assert.equal(androidPageColumns('/finance', 1280, undefined, menu).menuWidth, 325)
  assert.equal(androidPageColumns('/finance', 600, undefined, menu).menuWidth, 0)
  assert.equal(androidPageColumns('/finance', 1280, undefined).menuWidth, 0)
  assert.equal(androidPageColumns('/threads', 800, 630).channelsWidth, 320)
  assert.equal(androidPageColumns('/comms/inbox', 1280, undefined, menu, 35).menuWidth, 448)
  assert.equal(androidPageColumns('/comms/inbox', 800, undefined, menu, 20).menuWidth, 280)
  assert.equal(androidPageColumns('/comms/inbox', 800, undefined, menu, 50).menuWidth, 320)
})

test('Compose follows the owning tab even if a delayed screen message still names Channels', () => {
  const tabs = [{ key: 'comms' }, { key: 'channels' }, { key: 'dev' }]
  assert.equal(androidPageTab(tabs, 1, '/comms/conversations/one'), 0)
  assert.equal(androidPageTab(tabs, 0, '/channels/inbox/all'), 1)
  assert.equal(androidPageTab(tabs, 1, '/dev?tab=logs'), 2)
  assert.equal(androidPageTab(tabs, 1, '/account-menu'), 1)
  assert.equal(androidPageTab(tabs.slice(1), 1, '/comms'), 1)
  assert.equal(androidPageTab(tabs, 2, undefined), 2)
})

test('a cached tab follows its key through reorder, revocation and notification launches', () => {
  const tabs = [{ key: 'comms' }, { key: 'channels' }, { key: 'dev' }]
  assert.equal(launchTab(tabs, 'channels'), 1)
  assert.equal(launchTab(tabs, 'comms'), 0)
  assert.equal(launchTab(tabs, 'project:old'), -1)
  assert.equal(launchTab(tabs, 'comms', '/alerts'), -1)
})

test('the handoff deadline cannot drop a cached room while the document is still loading', () => {
  assert.equal(androidLaunchTimeout(false, null), null)
  assert.equal(androidLaunchTimeout(true, null), null)
  assert.equal(androidLaunchTimeout(false, '/channels'), null)
  assert.equal(androidLaunchTimeout(true, '/channels'), 12000)
  assert.equal(androidLaunchTimeout(true, '/login'), null)
  assert.equal(androidLaunchTimeout(true, '/settings'), null)
})

test('version two admits every Swift Clients pattern and Dev destination', () => {
  const file = new URL('../../modules/nessie-chat/ios/Clients/ClientsRoute.swift', import.meta.url)
  const source = readFileSync(fileURLToPath(file.href), 'utf8')
  const routes = [...source.matchAll(/\(\.\w+, "(\/[^"]+)"\)/g)].map(match => match[1]!.replace(/:\w+/g, 'one'))
  assert.ok(routes.length >= 45, 'read the Swift route list')
  for (const path of [...routes, '/dev', '/dev/machines?view=builds', '/dev/computers/one', '/dev/computers/one?view=sessions',
    '/dev/one/two?source=claude', '/dev/failing-ci', '/dev/model-preferences', '/dev/builderella', '/dev/builds/one',
    '/dev/builderella?fleet=flt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '/dev/deeptest', '/dev/deeptest/agreement',
    '/dev/work', '/dev/work/one', '/dev/work/one/sessions/two',
    '/dev/machines?view=capacity', '/dev/computers/one?view=availability', '/dev/t3/one/two',
    '/comms/newsletter?tab=forms&newForm=1&list=50000000-0000-4000-8000-000000000001',
    '/comms/newsletter?new=1&list=50000000-0000-4000-8000-000000000001',
    '/comms/newsletter/campaigns/50000000-0000-4000-8000-000000000001?tab=overview',
    '/comms/newsletter/campaigns/50000000-0000-4000-8000-000000000001?tab=recipients',
    '/comms/newsletter/forms?new=1']) assert.ok(isComposePage(path), path)
  assert.ok(isComposePage('/dev', true))
  for (const path of ['/dev/deeptest?kyc=return', '/dev/builderella?fleet=bad', '/dev/machines?view=load', '/dev/one/two?source=unknown', '/dev/work?view=done&view=open',
    '/comms//inbox', '/comms/accounts/%2e%2e', '/comms/customers/%00', '/comms/accounts/one/other']) {
    assert.equal(isComposePage(path), false, path)
  }
})

test('version two accepts channel, message, research and mail links without widening installed v1', () => {
  const id = '890df18a-a83f-46d6-8718-e03c7cb45702'
  const room = '/channels/' + id
  for (const path of ['/channels', '/channels/new', '/channels/inbox', '/channels/inbox/all', '/channels/inbox/compose',
    '/channels/inbox/all?subject=Budget%20review&from=alice&to=pat&since=2026-02-01',
    '/channels/inbox/mail/gmail/' + id + '?folder=all&subject=Budget%20review',
    '/channels/inbox/all?query=from%3Aalex', '/channels/inbox/mail/gmail/' + id + '?folder=all&query=proof',
    '/mail/compose', '/mail/gmail/' + id + '/provider-thread?folder=all',
    '/mail/gmail/' + id + '/compose?threadId=proof&agentCard=' + id,
    '/channels/inbox/mail/gmail/' + id + '/compose?threadId=proof&agentCard=' + id,
    '/channels/inbox/mail/mailbox/' + id + '/compose?folder=INBOX&agentCard=' + id,
    '/mail/mailbox/' + id + '/compose?folder=INBOX&agentCard=' + id,
    '/channels/inbox/mail/gmail/' + id + '/compose?compose=' + id,
    '/channels/inbox/mail/compose', '/channels/inbox/mail/gmail/' + id + '/threads/m?reply=1',
    '/unread-messages?channelId=' + id, '/threads?research=new', room, room + '/info/members/add',
    room + '/threads/' + id + '/replies/' + id + '?messageId=' + id, room + '?tab=files']) {
    assert.equal(isComposePage(path), true, path)
    assert.equal(isAndroidPage(path), false, path)
  }
  for (const path of [room + '?tab=unknown', room + '?message=42', room + '?agentCard=one', '/threads?research=42',
    '/channels/inbox/all?from=alex&other=1',
    '/channels/inbox/mail/mailbox/' + id + '/compose?agentCard=' + id + '&folder=a&folder=b',
    '/channels/inbox/mail/gmail/' + id + '/compose?agentCard=' + id + '&agentCard=' + id,
    '/mail/gmail/' + id + '/compose?agentCard=' + id + '&to=other',
    '/channels/inbox/mail/gmail/' + id + '/compose?agentCard=' + id + '&draftId=' + id,
    '/channels/inbox/all?query=a&other=b', '/mail/unknown/' + id + '/provider-thread',
    '/channels/inbox/mail/unknown/' + id, '/channels/inbox/mail/compose?bogus=1']) {
    assert.equal(isComposePage(path), false, path)
  }
})

test('sheet grants expire with the page underneath even when the next page is on the same team', () => {
  const admission = new AndroidAdmissions()
  const destination = { kind: 'chat', key: 'first', address: '/channels', generation: 'live' }
  const sheet = { owner: 's', routeKey: '/compose/channel', path: '/compose/channel?projectId=p',
    sheetFor: 'first', generation: 'live' }
  admission.move(destination)
  assert.ok(admission.admits(sheet))
  assert.equal(admission.admits({ ...sheet, routeKey: '/account-menu' }), false)
  admission.move({ ...destination, key: 'next' })
  assert.equal(admission.admits(sheet), false)
  admission.retireScope('live')
  admission.move(destination)
  assert.equal(admission.admits(sheet), false)
})

test('only the current Android route and live team can admit or renew an owner', () => {
  const admission = new AndroidAdmissions()
  const page = { owner: 'a', path: '/alerts', routeKey: '1', generation: 'team-one' }
  const target = { kind: 'chat', key: '1', address: '/alerts', generation: 'team-one' }
  assert.equal(admission.admits(page), false)
  admission.move(target)
  assert.equal(admission.admits(page), true)
  for (const other of [{ path: '/threads' }, { generation: 'team-two' }, { routeKey: '2' }]) {
    assert.equal(admission.admits({ ...page, ...other }), false)
  }
  admission.move({ ...target, kind: 'web' })
  assert.equal(admission.admits(page), false)
  admission.move(target)
  admission.retire(page.owner)
  assert.equal(admission.admits(page), false)
  admission.retireScope('team-one')
  admission.move(target)
  assert.equal(admission.admits({ ...page, owner: 'b' }), false)
})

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

test('tab matching resolves every top-level section and project shortcut without mixing finance and admin', () => {
  assert.equal(addressMatchesTab('/channels/room-1?msg=2', 'channels'), true)
  assert.equal(addressMatchesTab('/alerts', 'channels'), true)
  assert.equal(addressMatchesTab('/comms/inbox', 'comms'), true)
  assert.equal(addressMatchesTab('/mail', 'comms'), true)
  assert.equal(addressMatchesTab('/calendar', 'comms'), true)
  assert.equal(addressMatchesTab('/projects/p1/board', 'projects'), true)
  assert.equal(addressMatchesTab('/projects/p1/board', 'project:p1'), true)
  assert.equal(addressMatchesTab('/projects/p2/board', 'project:p1'), false)
  assert.equal(addressMatchesTab('/admin/finance', 'finance'), true)
  assert.equal(addressMatchesTab('/admin/finance', 'admin'), false)
  assert.equal(addressMatchesTab('/admin/agents', 'admin'), true)
  assert.equal(addressMatchesTab('/channels', 'projects', '/projects'), false)
  assert.equal(addressMatchesTab(null, 'channels'), false)
})
