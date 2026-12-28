import assert from 'node:assert/strict'
import test from 'node:test'
import { answer, faults, meOf, sessionOf, settled } from './core-fixtures'
import { navigationCopy } from './navigation/copy'
import { MENU_REFRESH_MS, MenuController, type MenuScene } from './navigation/menu-controller'
import {
  defineMenu, markCurrent, menuFold, menuRequest, menuRow, type MenuColumn, type MenuInput, type MenuSource,
} from './navigation/menu-model'
import { menuSlotOf, type MenuSlot } from './navigation/menu-slots'
import { settingsMenu } from './navigation/menus/admin'
import { clientsMenu, compareNames } from './navigation/menus/clients'
import { NO_CLIENTS_DATA } from './navigation/menus/clients-data'
import { devMenu } from './navigation/menus/dev'
import { readData, ReadRefusedError, readTotal } from './navigation/read'

const COPY = navigationCopy('en-GB')
const INPUT: MenuInput = {
  me: meOf(), copy: COPY, locale: 'en-GB', besideList: false, current: null, expanded: (_id, startsOpen) => startsOpen,
}
const SCENE: MenuScene = { session: sessionOf(), copy: COPY, locale: 'en-GB', besideList: false, current: null }
const ids = (column: MenuColumn | undefined): string[] => column?.entries.map(({ id }) => id) ?? []

/** A list with one row for each name it reads. */
const names = (id: string, root: string): MenuSource => defineMenu<string[]>({
  id, root,
  read: async get => await get(`/${id}`) as string[],
  draw: (rows = [], input) => ({ id, label: id, entries: [
    menuRow('top', id, root), ...menuFold({ id: 'group', title: 'Group', rows: rows.map(name =>
      menuRow(name, name, `${root}/${name}`)) }, input),
  ] }),
})

const setUp = (
  read: (path: string) => Promise<unknown>, comms = names('comms', '/comms'), dev = names('dev', '/dev'),
) => {
  const { report, messages } = faults()
  const opened: string[] = []
  const folds = new Map<string, boolean>()
  let tick: (() => void) | null = null
  const menus = new MenuController({
    sources: {
      '/comms': comms, '/dev': dev,
      '/admin': names('admin', '/admin'), '/settings': names('settings', '/settings'),
    },
    folds: {
      expanded: (menu, group, startsOpen) => folds.get(`${menu}/${group}`) ?? startsOpen,
      set: (menu, group, open) => { folds.set(`${menu}/${group}`, open) },
    },
    read: Object.assign(read, { total: () => Promise.resolve(0) }),
    write: () => Promise.resolve({ ok: true }),
    open: address => { opened.push(address) },
    report,
    timer: { every: (milliseconds, run) => {
      assert.equal(milliseconds, MENU_REFRESH_MS)
      tick = run
      return () => { tick = null }
    } },
  })
  return { menus, messages, opened, tick: () => tick?.(), ticking: () => tick !== null }
}

test('a list is drawn at once and again when its rows arrive', async () => {
  const { menus, messages } = setUp(() => Promise.resolve(['one', 'two']))
  menus.show(SCENE, ['/comms'])
  assert.deepEqual(ids(menus.drawn('/comms')?.model), ['top', 'group'])
  const { revision } = menus.drawn('/comms') ?? { revision: 0 }
  await settled()
  assert.deepEqual(ids(menus.drawn('/comms')?.model), ['top', 'group', 'one', 'two'])
  assert.equal(menus.drawn('/comms')?.revision, revision + 1)
  assert.deepEqual(messages(), [])
})

test('a list on screen is read again, and rows that did not change are not sent again', async () => {
  let reads = 0
  const { menus, tick, ticking } = setUp(() => {
    reads += 1
    return Promise.resolve(['one'])
  })
  menus.show(SCENE, ['/comms'])
  await settled()
  const revision = menus.drawn('/comms')?.revision
  tick()
  await settled()
  assert.equal(reads, 2)
  assert.equal(menus.drawn('/comms')?.revision, revision)
  menus.setForeground(false)
  assert.equal(ticking(), false)
  menus.setForeground(true)
  await settled()
  assert.equal(reads, 3)
  menus.show(SCENE, [])
  assert.equal(ticking(), false)
})

test('a list that never loaded offers another try, and one that did keeps its rows', async () => {
  let works = false
  const { menus, messages, tick } = setUp(() => works ? Promise.resolve(['one']) : Promise.reject(new Error('offline')))
  menus.show(SCENE, ['/comms'])
  await settled()
  const failed = menus.drawn('/comms')?.model.entries.at(-1)
  assert.equal(failed?.kind, 'error')
  assert.deepEqual(messages(), ['offline'])
  works = true
  assert.equal(menus.press('/comms', failed?.commands[0]?.id ?? ''), true)
  await settled()
  assert.deepEqual(ids(menus.drawn('/comms')?.model), ['top', 'group', 'one'])
  works = false
  tick()
  await settled()
  assert.deepEqual(ids(menus.drawn('/comms')?.model), ['top', 'group', 'one'])
})

test('a press opens a row or folds a group, and anything else is not a command', async () => {
  const { menus, opened } = setUp(() => Promise.resolve(['one']))
  menus.show(SCENE, ['/dev'])
  await settled()
  assert.equal(menus.press('/dev', 'open:/dev/one'), true)
  assert.deepEqual(opened, ['/dev/one'])
  menus.press('/dev', 'fold:group')
  assert.deepEqual(ids(menus.drawn('/dev')?.model), ['top', 'group'])
  menus.press('/dev', 'fold:group')
  assert.deepEqual(ids(menus.drawn('/dev')?.model), ['top', 'group', 'one'])
  assert.equal(menus.press('/dev', 'open:https://evil.example'), false)
  assert.equal(menus.press('/dev', 'account'), false)
})

test('no row of one team is drawn for another, however late its read lands', async () => {
  let land: (rows: string[]) => void = () => undefined
  const { menus } = setUp(() => new Promise(resolve => { land = resolve }))
  menus.show(SCENE, ['/comms'])
  const late = land
  menus.show({ ...SCENE, session: sessionOf({ generation: 'g2' }) }, ['/comms'])
  late(['private'])
  await settled()
  assert.deepEqual(ids(menus.drawn('/comms')?.model), ['top', 'group'])
  menus.end()
  assert.equal(menus.drawn('/comms'), null)
})

test('only an address inside the app is a row', () => {
  assert.deepEqual(menuRequest('open:/admin/agents'), { kind: 'open', address: '/admin/agents' })
  assert.deepEqual(menuRequest('fold:lists'), { kind: 'fold', id: 'lists' })
  assert.deepEqual(menuRequest('retry'), { kind: 'retry' })
  for (const command of ['open:', 'open:https://evil.example', 'fold:', '', 'back']) {
    assert.equal(menuRequest(command), null)
  }
})

test('one row is marked: the one that says most about the open screen', () => {
  const rows = [menuRow('inbox', 'Inbox', '/comms/inbox'), menuRow('mine', 'Mine', '/comms/inbox?view=mine'),
    menuRow('outbox', 'Outbox', '/comms/outbox')]
  const marked = (current: string | null): string[] =>
    markCurrent(rows, current).filter(({ selected }) => selected).map(({ id }) => id)
  assert.deepEqual(marked('/comms/inbox?view=mine'), ['mine'])
  assert.deepEqual(marked('/comms/inbox?view=all'), ['inbox'])
  assert.deepEqual(marked('/comms/outbox/m1'), ['outbox'])
  assert.deepEqual(marked('/comms/outreach'), [])
  assert.deepEqual(marked(null), [])
})

test('only the sections the core draws have a slot', () => {
  const slots: (MenuSlot | null)[] = ['/comms', '/dev', '/admin', '/settings', '/channels', '/toString'].map(menuSlotOf)
  assert.deepEqual(slots, ['/comms', '/dev', '/admin', '/settings', null, null])
})

test('tickets that wait for the person come first in Dev, and an unknown stage is left out of the hint', async () => {
  const items = [
    { taskId: 't1', title: 'Fix login', key: 'N-1', stage: 'no_such_stage' },
    { taskId: 't2', title: 'Add search', key: 'N-2', stage: 'needs_you' }, { title: 'No id' },
  ]
  const get = Object.assign(() => Promise.resolve({ items }), { total: () => Promise.resolve(0) })
  const column = devMenu.draw(await devMenu.read(get, INPUT, undefined), INPUT)
  const shown = ids(column)
  assert.ok(shown.indexOf('dev-ticket-t2') > 0)
  assert.ok(shown.indexOf('dev-ticket-t2') < shown.indexOf('dev-ticket-t1'))
  assert.equal(column.entries.find(({ id }) => id === 'dev-ticket-t1')?.hint, 'N-1')
})

const menuRequestCommand = (command: string): string => {
  const request = menuRequest(command)
  return request?.kind === 'act' ? request.command : ''
}

const T3_LIST = {
  executorId: 'm1', label: 'Studio', enabled: true, available: true, serviceOnly: false,
  snapshot: { environmentId: 'e1', rows: [
    { id: 'ask', title: 'Waits', status: 'approval', section: 'active', updatedAt: '2026-12-01T10:00:00Z',
      canOrganize: true, supportsGroups: false },
    { id: 'done', title: 'Done', status: 'ready', settled: true, updatedAt: '2026-12-01T09:00:00Z' },
  ] },
}

const devRead = (lists: unknown[]) => Object.assign(
  (path: string) => readData(() => Promise.resolve(answer(path.endsWith('/t3-sessions') ? lists : {})), path),
  { total: () => Promise.resolve(0) })

test('the Dev menu opens a T3 session from the API on phone and tablet', async t => {
  for (const besideList of [false, true]) {
    await t.test(besideList ? 'tablet sidebar' : 'phone menu', async () => {
      const target = '/dev/t3/m1/ask'
      const { menus, opened } = setUp(devRead([T3_LIST]), undefined, devMenu)
      menus.show({ ...SCENE, besideList, current: '/dev' }, ['/dev'])
      await settled()
      const row = (id: string) => menus.drawn('/dev')?.model.entries.find(entry => entry.id === id)
      const order = menus.drawn('/dev')?.model.entries.map(entry => entry.id) ?? []
      assert.equal(order[0], 'dev-t3')
      assert.ok(row('dev-t3-m1/ask'))
      assert.ok(order.indexOf('dev-t3-m1/ask') < order.indexOf('dev-tools'))
      assert.equal(menus.press('/dev', row('dev-t3')?.commands[0]?.id ?? ''), true)
      assert.equal(row('dev-t3-m1/ask'), undefined)
      assert.equal(menus.press('/dev', row('dev-t3')?.commands[0]?.id ?? ''), true)
      assert.equal(menus.press('/dev', row('dev-t3-m1/ask')?.commands[0]?.id ?? ''), true)
      assert.deepEqual(opened, [target])
    })
  }
})

test('T3 project colours follow the icon override, independently of the thread status', async () => {
  const session = { ...T3_LIST.snapshot.rows[0], projectTitle: 'Studio', projectMonogram: 'SO', projectColor: 'teal' }
  const rows = [
    { ...session, id: 'normal' },
    { ...session, id: 'custom', projectIcon: { kind: 'monogram', text: 'NS', color: 'rose' } },
    { ...session, id: 'drawing', projectIcon: { kind: 'lucide', name: 'code', color: 'indigo' } },
    { ...session, id: 'older', projectColor: undefined },
    { ...session, id: 'emoji', projectIcon: { kind: 'emoji', emoji: '🌊' } },
  ]
  const source = { ...T3_LIST, snapshot: { ...T3_LIST.snapshot, rows } }
  const data = await devMenu.read(devRead([source]), INPUT, undefined)
  const { entries } = devMenu.draw(data, INPUT)
  const badge = (id: string) => {
    const entry = entries.find(row => row.id === 'dev-t3-m1/' + id)
    assert.equal(entry?.tone, 'approval')
    return [entry?.glyph, entry?.color]
  }
  assert.deepEqual(badge('normal'), ['SO', 'teal'])
  assert.deepEqual(badge('custom'), ['NS', 'rose'])
  assert.deepEqual(badge('drawing'), ['SO', 'indigo'])
  assert.deepEqual(badge('older'), ['SO', 'auto'])
  assert.deepEqual(badge('emoji'), ['🌊', undefined])
})

test('the Dev list folds T3 sessions, counts who waits, and offers the row changes', async () => {
  const input = { ...INPUT, expanded: () => true }
  const data = await devMenu.read(devRead([T3_LIST]), input, undefined)
  const { entries } = devMenu.draw(data, input)
  const header = entries.find(({ id }) => id === 'dev-t3')
  assert.equal(header?.count, '1')
  assert.equal(header?.badge, '1')
  const row = entries.find(({ id }) => id === 'dev-t3-m1/ask')
  assert.equal(row?.accessories?.[0]?.warning, true)
  assert.ok(row?.accessories?.some(item => item.icon === 'clock'))
  const settle = row?.context?.find(({ label }) => label === input.copy.dev.t3.organize.settle)
  const write = devMenu.act?.(menuRequestCommand(settle?.id ?? ''), data, input)
  assert.equal(write?.path, '/api/v1/executors/m1/t3-sessions/ask/organize')
  assert.deepEqual(write?.body, { action: 'settle' })
  assert.equal(write?.refusal({ ok: true }), null)
  assert.ok(write?.refusal({ ok: false, code: 'offline' })?.body.includes('Studio'))
  assert.ok(entries.some(({ id }) => id === 'dev-t3-settled'))
})

test('a folded project keeps every machine\'s sessions together and still shows who waits for the person', async () => {
  const group = { id: 'nessie-shop', name: 'Shop' }
  const [waiting, quiet] = [T3_LIST.snapshot.rows[0], { id: 'quiet', title: 'Quiet', status: 'ready' }]
  const other = { ...T3_LIST, executorId: 'm2', label: 'Laptop', snapshot: { environmentId: 'e2', rows: [
    { ...quiet, id: 'remote', title: 'Remote', group, updatedAt: '2026-12-01T08:00:00Z' },
  ] } }
  const main = { ...T3_LIST, snapshot: { ...T3_LIST.snapshot, rows: [
    { ...waiting, group }, { ...quiet, group, updatedAt: '2026-12-01T09:00:00Z' },
    { ...quiet, id: 'loose', title: 'Loose', updatedAt: '2026-12-01T07:00:00Z' },
  ] } }
  const { menus } = setUp(devRead([main, other]), devMenu)
  menus.show({ ...SCENE, besideList: true, current: '/dev' }, ['/dev'])
  await settled()
  const entry = (id: string) => menus.drawn('/dev')?.model.entries.find(row => row.id === id)
  const rows = () => (menus.drawn('/dev')?.model.entries ?? [])
    .filter(row => row.id.startsWith('dev-t3-m')).map(row => row.title)
  const fold = 'dev-t3-group-id:nessie-shop'
  assert.equal(entry(fold)?.title, 'Shop')
  assert.deepEqual(rows(), ['Waits', 'Quiet', 'Remote', 'Loose'])
  assert.ok(menus.press('/dev', 'fold:' + fold))
  assert.deepEqual(rows(), ['Waits', 'Loose'])
  assert.equal(entry(fold)?.badge, '1')
  assert.ok(menus.press('/dev', 'fold:' + fold))
  assert.deepEqual(rows(), ['Waits', 'Quiet', 'Remote', 'Loose'])
})

test('Dev reads the API array, searches every shelf, and forgets filters on a team switch', async () => {
  const other = { ...T3_LIST, executorId: 'm2', label: 'Laptop', snapshot: { environmentId: 'e2', rows: [{
    id: 'remote', updatedAt: '2026-12-03T12:00:00Z', projectTitle: 'Store', branch: 'fix/cart',
    title: 'Checkout', provider: 'codex', pullRequestCount: 2, pinned: true,
  }] } }
  const main = { ...T3_LIST, snapshot: { ...T3_LIST.snapshot, rows: T3_LIST.snapshot.rows.map(row =>
    ({ ...row, projectTitle: 'Shop' })) } }
  const { menus, tick } = setUp(devRead([main, other, { ...other, serviceOnly: true, executorId: 'private' }]), devMenu)
  const entries = () => menus.drawn('/dev')?.model.entries ?? []
  const rows = () => entries().filter(row => row.kind === 'row').map(row => row.title)
  menus.show(SCENE, ['/dev'])
  await settled()
  assert.deepEqual(rows(), ['Checkout', 'Waits'])
  const first = entries().find(row => row.title === 'Checkout')
  assert.equal(first?.accessories?.find(item => item.icon === 'merge')?.text, '2')
  assert.equal(first?.accessories?.find(item => item.icon === 'bot')?.label, 'codex')
  assert.equal(menus.press('/dev', 'filter:machine:private'), false)
  assert.equal(menus.press('/dev', 'filter:machine', 'private'), false)
  assert.ok(menus.press('/dev', 'filter:machine:m1'))
  assert.deepEqual(rows(), ['Waits', 'Done'])
  menus.press('/dev', 'filter:project:Store')
  assert.ok(entries().some(row => row.id === 'dev-t3-none'))
  menus.press('/dev', 'filter:machine:')
  menus.press('/dev', 'filter:search', 'FIX/cart')
  assert.deepEqual(rows(), ['Checkout'])
  menus.press('/dev', 'filter:project:')
  menus.press('/dev', 'filter:search', 'done')
  tick()
  await settled()
  assert.deepEqual(rows(), ['Done'])
  menus.show({ ...SCENE, session: { ...SCENE.session, generation: 'other-team' } }, ['/dev'])
  await settled()
  assert.deepEqual(rows(), ['Checkout', 'Waits'])
})

test('Dev can keep the session list offline but drops it as soon as the server refuses access', async () => {
  const previous = await devMenu.read(devRead([T3_LIST]), INPUT, undefined)
  const read = (error: Error) => devMenu.read(Object.assign(() => Promise.reject(error), {
    total: () => Promise.resolve(0),
  }), INPUT, previous)
  const listed = async (error: Error) => ids(devMenu.draw(await read(error), INPUT)).includes('dev-t3-m1/ask')
  assert.ok(await listed(new Error('offline')))
  for (const status of [401, 403, 404, 410]) assert.equal(await listed(new ReadRefusedError(status, null)), false)
})

test('a folded archive pages beyond 15 rows, restores, and keeps the selected row on a tablet', async () => {
  const archived = Array.from({ length: 18 }, (_, i) => ({
    id: 'old-' + i, title: 'Previous ' + i, archived: true, canOrganize: true, updatedAt: '2026-12-01T10:00:00Z',
  }))
  const { menus } = setUp(devRead([{ ...T3_LIST, snapshot: { ...T3_LIST.snapshot, rows: archived } }]), devMenu)
  menus.show({ ...SCENE, besideList: true, current: '/dev/t3/m1/old-9' }, ['/dev'])
  await settled()
  const rows = () => menus.drawn('/dev')?.model.entries.filter(row => row.id.startsWith('dev-t3-m1/')) ?? []
  assert.equal(rows().length, 0)
  menus.press('/dev', 'fold:dev-t3-archived')
  assert.equal(rows().length, 15)
  assert.ok(menus.press('/dev', 'filter:dev-t3-archived', '1'))
  assert.equal(rows().length, 18)
  const selected = rows().find(row => row.selected)
  assert.equal(selected?.title, 'Previous 9')
  assert.equal(selected?.context?.[0]?.label, COPY.dev.t3.organize.restore)
})

test('the Dev list says that T3 sessions are off', async () => {
  const input = { ...INPUT, expanded: () => true }
  const data = await devMenu.read(devRead([{ ...T3_LIST, enabled: false, snapshot: null }]), input, undefined)
  const note = devMenu.draw(data, input).entries.find(({ id }) => id === 'dev-t3-empty')
  assert.equal(note?.title, input.copy.dev.t3.off)
})

test('Clients draws its pages before any read, and Finance only where the team has it', () => {
  assert.ok(ids(clientsMenu.draw(undefined, INPUT)).includes('finance'))
  const without = clientsMenu.draw(undefined, { ...INPUT, me: meOf({ sections: ['comms'] }) })
  assert.ok(!ids(without).includes('finance'))
  assert.ok(ids(without).includes('dashboard'))
})

test('no two lines of Clients share an id, because the lists draw a repeated one twice', () => {
  const box = { id: 'm1', source: 'mailbox', label: 'Post', address: 'post@acme.example', shared: true, problem: null }
  const drawn = clientsMenu.draw({ ...NO_CLIENTS_DATA, mailboxes: [box] }, INPUT)
  assert.deepEqual(ids(drawn).filter((id, index, all) => all.indexOf(id) !== index), [])
})

test('one refused read leaves the rest of Clients, and none at all is a failure', async () => {
  const paths: string[] = []
  const get = Object.assign((path: string): Promise<unknown> => {
    paths.push(path)
    return path === '/api/v1/comms/contact-lists'
      ? Promise.resolve({ lists: [{ id: 'l1', name: 'Friends', count: 2 }] }) : Promise.reject(new Error('refused'))
  }, { total: () => Promise.resolve(0) })
  const data = await clientsMenu.read(get, INPUT, undefined) as { lists: unknown[] }
  assert.deepEqual(data.lists, [{ id: 'l1', name: 'Friends', count: 2 }])
  // The people of each stage are read only while their group is open.
  assert.ok(!paths.includes('/api/v1/comms/overview/stages'))
  const none = Object.assign(() => Promise.reject(new Error('offline')), { total: () => Promise.resolve(0) })
  await assert.rejects(clientsMenu.read(none, INPUT, undefined), /offline/)
})

test('People opens its page separately from the saved stages disclosure and explains each empty state', async () => {
  const paths: string[] = []
  let state = 'not_configured'
  const { menus, opened, tick } = setUp(async path => {
    paths.push(path)
    return path.endsWith('/stages') ? { state, teamId: 'team', stages: [] } : {}
  }, clientsMenu)
  const row = (id: string) => menus.drawn('/comms')?.model.entries.find(entry => entry.id === id)
  const status = () => row('record-stages:status')?.title
  const words = COPY.clients.stageStatus
  menus.show(SCENE, ['/comms'])
  await settled()
  assert.equal(status(), undefined)
  paths.length = 0
  const people = row('contacts:people')
  menus.press('/comms', people?.commands.find(it => it.role === 'select')?.id ?? '')
  assert.deepEqual(opened, ['/comms/customers?view=people'])
  const toggle = people?.commands.find(it => it.role === 'disclosure')?.id ?? ''
  menus.press('/comms', toggle)
  assert.equal(row('contacts:people')?.expanded, true)
  assert.equal(status(), words.loading)
  await settled()
  assert.deepEqual(paths, ['/api/v1/comms/overview/stages'])
  assert.equal(status(), words.notConfigured)
  assert.equal(row('record-stages:status')?.kind, 'note')
  assert.ok(row('contacts:forms'))
  menus.press('/comms', 'fold:contacts')
  paths.length = 0
  tick()
  await settled()
  assert.ok(!paths.some(path => path.includes('/overview/')))
  assert.equal(status(), undefined)
  state = 'needs_team'
  menus.press('/comms', 'fold:contacts')
  await settled()
  assert.equal(status(), words.needsTeam)
  state = 'ready'
  tick()
  await settled()
  assert.equal(status(), words.empty)
  menus.press('/comms', toggle)
  assert.equal(status(), undefined)
})

test('People offers retry, publishes links ahead of counts, and removes stale links on refusal', async () => {
  let answer: unknown = { state: 'unavailable' }
  let finish: (data: unknown) => void = () => undefined
  const { menus, tick } = setUp(async path => {
    if (path.endsWith('/lifecycle')) return new Promise(resolve => { finish = resolve })
    if (!path.endsWith('/stages')) return {}
    if (answer instanceof Error) throw answer
    return answer
  }, clientsMenu)
  const row = (id: string) => menus.drawn('/comms')?.model.entries.find(entry => entry.id === id)
  const status = () => row('record-stages:status')
  const words = COPY.clients.stageStatus
  menus.show(SCENE, ['/comms'])
  await settled()
  menus.press('/comms', 'fold:records')
  await settled()
  assert.equal(status()?.title, words.error)
  const ready = { state: 'ready', teamId: 'team', stages: [{ key: 'trial', label: 'Trial' }] }
  answer = ready
  menus.press('/comms', status()?.commands[0]?.id ?? '')
  await settled()
  assert.equal(status(), undefined)
  assert.equal(row('stage:trial')?.commands[0]?.id, 'open:/comms/customers?view=people&stage=trial&team=team')
  assert.equal(row('stage:trial')?.count, undefined)
  finish({ ...ready, teamId: 'other', stages: [{ key: 'trial', count: 7 }] })
  await settled()
  assert.equal(row('stage:trial')?.count, undefined)
  tick()
  await settled()
  finish({ ...ready, stages: [{ key: 'trial', count: 3 }] })
  await settled()
  assert.equal(row('stage:trial')?.count, '3')
  answer = new ReadRefusedError(503, null)
  tick()
  await settled()
  assert.equal(row('stage:trial')?.title, 'Trial')
  assert.equal(status()?.title, words.refreshFailed)
  answer = new ReadRefusedError(403, null)
  menus.press('/comms', status()?.commands[0]?.id ?? '')
  await settled()
  assert.equal(row('stage:trial'), undefined)
  assert.equal(status()?.title, words.denied)
  assert.deepEqual(status()?.commands, [])
})

test('each Clients stage wears its own mark, in its own colour or its tone', () => {
  const stages = [
    { key: 'uncontacted', label: 'Uncontacted', count: 3, mark: 'uncontacted', color: '#88929e' },
    { key: 'prospect', label: 'Prospect', count: 2 },
    { key: 'vip', label: 'VIP', count: 1, icon: 'trophy' },
  ]
  const column = clientsMenu.draw({ ...NO_CLIENTS_DATA, hasCrm: true, people: { teamId: 'team', stages } },
    { ...INPUT, expanded: () => true })
  const row = (id: string) => column?.entries.find(({ id: at }) => at === id)
  assert.equal(row('stage:uncontacted')?.face, 'smile')
  assert.equal(row('stage:uncontacted')?.color, '#88929e')
  assert.equal(row('stage:vip')?.icon, 'trophy')
  assert.equal(row('stage:prospect')?.icon, 'lifecycleStage')
  assert.equal(row('stage:prospect')?.tone, 'info')
})

test('each mailbox of Clients opens its own settings, a shared one where the team manages it', () => {
  const mailboxes = [
    { id: 'm1', source: 'mailbox', label: 'Mine', address: 'me@acme.com', shared: false, problem: null },
    { id: 'm2', source: 'mailbox', label: 'Support', address: 'support@acme.com', shared: true, problem: null },
    { id: 'm3', source: 'mailbox', label: 'Sales', address: 'sales@acme.com', shared: true, problem: 'off' as const },
    { id: 'g1', source: 'gmail', label: 'Gmail', address: 'me@gmail.com', shared: false, problem: null },
    { id: 'o1', source: 'microsoft', label: 'Outlook', address: 'me@corp.com', shared: false, problem: null },
  ]
  const accounts = [
    { id: 'e2', label: 'Support', provider: 'email', mailbox: 'm2', personal: false },
    { id: 'e9', label: 'Page', provider: 'facebook', mailbox: '', personal: false },
  ]
  const column = clientsMenu.draw({ ...NO_CLIENTS_DATA, accounts, mailboxes }, { ...INPUT, expanded: () => true })
  const row = (id: string) => column.entries.find(({ id: at }) => at === id)
  const settings = (id: string) => row(id)?.commands.filter(({ role }) => role === 'menu')
    .flatMap(({ items }) => items ?? []).map(item => [item.label, menuRequest(item.id)])
  const opens = (address: string) => [['Open mailbox settings', { kind: 'open', address }]]
  assert.deepEqual(settings('mailbox:mailbox:m1'), opens('/settings/accounts/mailbox:m1'))
  // A shared mailbox that is also a channel keeps its queue's address and gains the same action.
  assert.deepEqual(settings('mailbox:mailbox:m2'), opens('/admin/connections/mailbox:m2'))
  assert.equal(row('mailbox:mailbox:m2')?.commands[0]?.id, 'open:/comms/inbox?view=all&endpoint=e2')
  // One that cannot be read is fixed there too.
  assert.deepEqual(settings('mailbox:mailbox:m3'), opens('/admin/connections/mailbox:m3'))
  assert.deepEqual(settings('mailbox:gmail:g1'), opens('/settings/accounts/comms:g1'))
  assert.deepEqual(settings('mailbox:microsoft:o1'), opens('/settings/accounts/comms:o1'))
  assert.deepEqual(settings('account:e9'), [])
})

test('addresses sort by company and then by person', () => {
  assert.deepEqual(['zoe@acme.com', 'Ann@zeta.com', 'bob@Acme.com'].sort(compareNames),
    ['bob@Acme.com', 'zoe@acme.com', 'Ann@zeta.com'])
})

test('trimMemory drops off-screen lists and keeps visible menu stable while backgrounded', async () => {
  const { menus } = setUp(() => Promise.resolve(['one']))
  menus.show(SCENE, ['/comms'])
  await settled()
  menus.show(SCENE, ['/dev'])
  await settled()
  const before = menus.drawn('/dev')
  assert.ok(menus.drawn('/comms'))
  assert.ok(before)
  menus.setForeground(false)
  menus.trimMemory(true)
  assert.equal(menus.drawn('/comms'), null)
  // Re-calling show() while backgrounded must not clobber the drawn visible menu or bump its revision.
  menus.show(SCENE, ['/dev'])
  assert.equal(menus.drawn('/dev')?.revision, before.revision)
  assert.deepEqual(ids(menus.drawn('/dev')?.model), ['top', 'group', 'one'])
})

test('an answer is its data, a count is its total, and a refusal keeps its status and no text', async () => {
  const counted = (): Promise<Response> =>
    Promise.resolve(new Response(JSON.stringify({ data: [], meta: { total: 3 } }), { status: 200 }))
  assert.equal(await readTotal(counted, '/runs?countOnly=true'), 3)
  assert.equal(await readTotal(() => Promise.resolve(answer([])), '/runs?countOnly=true'), 0)
  assert.deepEqual(await readData(() => Promise.resolve(answer({ a: 1 })), '/a'), { a: 1 })
  await assert.rejects(readData(() => Promise.resolve(answer({ code: 'NO', message: 'Ada may not' }, 403)), '/a'),
    { name: 'ReadRefusedError', status: 403, code: 'NO', message: 'The server answered 403 (NO).' })
})

test('Google has its own mark in your settings, where the other rows have an icon', () => {
  const rows = settingsMenu.draw(null, INPUT).entries
  assert.deepEqual(rows.filter(({ icon }) => !icon).map(({ id, mark }) => [id, mark]), [['/settings/google', 'google']])
})
