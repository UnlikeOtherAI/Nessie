import assert from 'node:assert/strict'
import test from 'node:test'
import { answer, settled } from './core-fixtures'
import { COPY, ids, INPUT, SCENE, setUp } from './menu-fixtures'
import { menuRequest } from './navigation/menu-model'
import { devMenu } from './navigation/menus/dev'
import { sessionsMenu } from './navigation/menus/dev-sessions'
import { readData, ReadRefusedError } from './navigation/read'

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

test('Dev links to Sessions right below Machines, says how many wait, and lists no session itself', async () => {
  for (const besideList of [false, true]) {
    const { menus, opened } = setUp(devRead([T3_LIST]), devMenu)
    menus.show({ ...SCENE, besideList, current: '/dev/t3/m1/ask' }, ['/dev'])
    await settled()
    const entries = menus.drawn('/dev')?.model.entries ?? []
    const order = entries.map(entry => entry.id)
    assert.equal(order[order.indexOf('dev-machines') + 1], 'dev-sessions')
    assert.ok(!order.some(id => id.startsWith('dev-t3')))
    const row = entries.find(({ id }) => id === 'dev-sessions')
    assert.deepEqual([row?.title, row?.mark, row?.badge], [COPY.dev.sessions, 't3code', '1'])
    // Beside its list, an open session belongs to Sessions.
    assert.deepEqual(entries.filter(entry => entry.selected).map(entry => entry.id), besideList ? ['dev-sessions'] : [])
    assert.equal(menus.press('/dev', row?.commands[0]?.id ?? ''), true)
    assert.deepEqual(opened, ['/dev/sessions'])
  }
})

test('the Sessions screen opens a T3 session from the API on phone and tablet', async () => {
  for (const besideList of [false, true]) {
    const { menus, opened } = setUp(devRead([T3_LIST]), sessionsMenu)
    menus.show({ ...SCENE, besideList, current: '/dev/sessions' }, ['/dev/sessions'])
    await settled()
    const entries = menus.drawn('/dev/sessions')?.model.entries ?? []
    assert.equal(entries[0]?.kind, 'filters')
    const row = entries.find(({ id }) => id === 'dev-t3-m1/ask')
    assert.equal(menus.press('/dev/sessions', row?.commands[0]?.id ?? ''), true)
    assert.deepEqual(opened, ['/dev/t3/m1/ask'])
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
  const data = await sessionsMenu.read(devRead([source]), INPUT, undefined)
  const { entries } = sessionsMenu.draw(data, INPUT)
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

test('the Sessions list marks who waits and offers the row changes', async () => {
  const input = { ...INPUT, expanded: () => true }
  const data = await sessionsMenu.read(devRead([T3_LIST]), input, undefined)
  const { entries } = sessionsMenu.draw(data, input)
  const row = entries.find(({ id }) => id === 'dev-t3-m1/ask')
  assert.equal(row?.accessories?.[0]?.warning, true)
  assert.ok(row?.accessories?.some(item => item.icon === 'clock'))
  const settle = row?.context?.find(({ label }) => label === input.copy.dev.t3.organize.settle)
  const write = sessionsMenu.act?.(menuRequestCommand(settle?.id ?? ''), data, input)
  assert.equal(write?.path, '/api/v1/executors/m1/t3-sessions/ask/organize')
  assert.deepEqual(write?.body, { action: 'settle' })
  assert.equal(write?.refusal({ ok: true }), null)
  assert.ok(write?.refusal({ ok: false, code: 'offline' })?.body.includes('Studio'))
  assert.ok(entries.some(({ id }) => id === 'dev-t3-settled'))
})

const GROUPED = () => {
  const group = { id: 'nessie-shop', name: 'Shop', icon: { kind: 'monogram', text: 'SH', color: 'rose' } }
  const quiet = { id: 'quiet', title: 'Quiet', status: 'ready', projectTitle: 'Shop', provider: 'codex' }
  const waiting = { ...T3_LIST.snapshot.rows[0], projectTitle: 'Shop', provider: 'codex', group }
  return [{ ...T3_LIST, snapshot: { ...T3_LIST.snapshot, rows: [
    waiting, { ...quiet, group, updatedAt: '2026-12-01T09:00:00Z' },
    { ...quiet, id: 'loose', title: 'Loose', updatedAt: '2026-12-01T07:00:00Z' },
  ] } }, { ...T3_LIST, executorId: 'm2', label: 'Laptop', snapshot: { environmentId: 'e2', rows: [
    { ...quiet, id: 'remote', title: 'Remote', group, updatedAt: '2026-12-01T08:00:00Z', status: 'working' },
  ] } }]
}
const FOLD = 'dev-t3-group-id:nessie-shop'

test('a folded project keeps every machine\'s sessions together and still shows who waits for the person', async () => {
  const { menus } = setUp(devRead(GROUPED()), sessionsMenu)
  const entries = () => menus.drawn('/dev/sessions')?.model.entries ?? []
  const fold = () => entries().find(row => row.id === FOLD)
  const rows = () => entries().filter(row => row.kind === 'row').map(row => row.title)
  menus.show(SCENE, ['/dev/sessions'])
  await settled()
  assert.deepEqual([fold()?.title, fold()?.count, fold()?.tone], ['Shop', '3', undefined])
  assert.deepEqual(rows(), ['Waits', 'Quiet', 'Remote', 'Loose'])
  assert.ok(menus.press('/dev/sessions', 'fold:' + FOLD))
  assert.deepEqual(rows(), ['Waits', 'Loose'])
  assert.deepEqual([fold()?.badge, fold()?.tone], ['1', 'attention'])
  // Beside the list, the open session stays too.
  menus.show({ ...SCENE, besideList: true, current: '/dev/t3/m2/remote' }, ['/dev/sessions'])
  await settled()
  assert.deepEqual(rows(), ['Waits', 'Remote', 'Loose'])
  assert.ok(menus.press('/dev/sessions', 'fold:' + FOLD))
  assert.deepEqual(rows(), ['Waits', 'Quiet', 'Remote', 'Loose'])
})

test('a T3 group draws as T3 draws it: one step in, with only what its sessions do not share', async () => {
  const { entries } = sessionsMenu.draw(await sessionsMenu.read(devRead(GROUPED()), INPUT, undefined), INPUT)
  const [head, ...rows] = entries.slice(entries.findIndex(({ id }) => id === FOLD))
  assert.deepEqual([head?.kind, head?.glyph, head?.color], ['fold', 'SH', 'rose'])
  // Two computers, one project and one provider: only the computer is said.
  assert.deepEqual(rows.map(row => [row.depth, row.hint]), [[1, 'Studio'], [1, 'Studio'], [1, 'Laptop'], [0, 'Studio']])
  const said = (at: number) => rows[at]?.accessories?.map(({ icon }) => icon) ?? []
  assert.deepEqual([said(0), said(1), said(3)], [['circleAlert'], [], ['clock', 'folder', 'bot']])
  // A session beside the groups follows them without a heading of its own.
  assert.ok(!entries.some(({ id }) => id === 'dev-t3-group-none'))
})

test('Sessions reads the API array, searches every shelf, and forgets filters on a team switch', async () => {
  const other = { ...T3_LIST, executorId: 'm2', label: 'Laptop', snapshot: { environmentId: 'e2', rows: [{
    id: 'remote', updatedAt: '2026-12-03T12:00:00Z', projectTitle: 'Store', branch: 'fix/cart',
    title: 'Checkout', provider: 'codex', pullRequestCount: 2, pinned: true,
  }] } }
  const main = { ...T3_LIST, snapshot: { ...T3_LIST.snapshot, rows: T3_LIST.snapshot.rows.map(row =>
    ({ ...row, projectTitle: 'Shop' })) } }
  const { menus, tick } = setUp(devRead([main, other, { ...other, serviceOnly: true, executorId: 'private' }]), sessionsMenu)
  const entries = () => menus.drawn('/dev/sessions')?.model.entries ?? []
  const rows = () => entries().filter(row => row.kind === 'row').map(row => row.title)
  menus.show(SCENE, ['/dev/sessions'])
  await settled()
  assert.deepEqual(rows(), ['Checkout', 'Waits'])
  const first = entries().find(row => row.title === 'Checkout')
  assert.equal(first?.accessories?.find(item => item.icon === 'merge')?.text, '2')
  assert.equal(first?.accessories?.find(item => item.icon === 'bot')?.label, 'codex')
  assert.equal(menus.press('/dev/sessions', 'filter:machine:private'), false)
  assert.equal(menus.press('/dev/sessions', 'filter:machine', 'private'), false)
  assert.ok(menus.press('/dev/sessions', 'filter:machine:m1'))
  assert.deepEqual(rows(), ['Waits', 'Done'])
  menus.press('/dev/sessions', 'filter:project:Store')
  assert.ok(entries().some(row => row.id === 'dev-t3-none'))
  menus.press('/dev/sessions', 'filter:machine:')
  menus.press('/dev/sessions', 'filter:search', 'FIX/cart')
  assert.deepEqual(rows(), ['Checkout'])
  menus.press('/dev/sessions', 'filter:project:')
  menus.press('/dev/sessions', 'filter:search', 'done')
  tick()
  await settled()
  assert.deepEqual(rows(), ['Done'])
  menus.show({ ...SCENE, session: { ...SCENE.session, generation: 'other-team' } }, ['/dev/sessions'])
  await settled()
  assert.deepEqual(rows(), ['Checkout', 'Waits'])
})

test('Sessions keeps its list offline but drops it as soon as the server refuses access', async () => {
  const previous = await sessionsMenu.read(devRead([T3_LIST]), INPUT, undefined)
  const read = (error: Error) => sessionsMenu.read(Object.assign(() => Promise.reject(error), {
    total: () => Promise.resolve(0),
  }), INPUT, previous)
  const listed = async (error: Error) => ids(sessionsMenu.draw(await read(error), INPUT)).includes('dev-t3-m1/ask')
  assert.ok(await listed(new Error('offline')))
  for (const status of [401, 403, 404, 410]) assert.equal(await listed(new ReadRefusedError(status, null)), false)
})

test('a folded archive pages beyond 15 rows, restores, and keeps the selected row on a tablet', async () => {
  const archived = Array.from({ length: 18 }, (_, i) => ({
    id: 'old-' + i, title: 'Previous ' + i, archived: true, canOrganize: true, updatedAt: '2026-12-01T10:00:00Z',
  }))
  const { menus } = setUp(devRead([{ ...T3_LIST, snapshot: { ...T3_LIST.snapshot, rows: archived } }]), sessionsMenu)
  menus.show({ ...SCENE, besideList: true, current: '/dev/t3/m1/old-9' }, ['/dev/sessions'])
  await settled()
  const rows = () => menus.drawn('/dev/sessions')?.model.entries.filter(row => row.id.startsWith('dev-t3-m1/')) ?? []
  assert.equal(rows().length, 0)
  menus.press('/dev/sessions', 'fold:dev-t3-archived')
  assert.equal(rows().length, 15)
  assert.ok(menus.press('/dev/sessions', 'filter:dev-t3-archived', '1'))
  assert.equal(rows().length, 18)
  const selected = rows().find(row => row.selected)
  assert.equal(selected?.title, 'Previous 9')
  assert.equal(selected?.context?.[0]?.label, COPY.dev.t3.organize.restore)
})

test('the Sessions list says that T3 sessions are off', async () => {
  const input = { ...INPUT, expanded: () => true }
  const data = await sessionsMenu.read(devRead([{ ...T3_LIST, enabled: false, snapshot: null }]), input, undefined)
  const note = sessionsMenu.draw(data, input).entries.find(({ id }) => id === 'dev-t3-empty')
  assert.equal(note?.title, input.copy.dev.t3.off)
})
