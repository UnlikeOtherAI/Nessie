import assert from 'node:assert/strict'
import test from 'node:test'
import { answer, id, meOf, sessionOf } from './core-fixtures'
import type { MeResponse } from './contract'
import { navigationCopy } from './navigation/copy'
import { readManagesPeople, readNavigationFacts } from './navigation/facts'
import { ReadRefusedError } from './navigation/read'
import { orderToSave, saveSectionOrder } from './navigation/section-order'
import { sectionsFor } from './navigation/sections'

const COPY = navigationCopy('en-GB')
const keys = (me: MeResponse, facts = {}): string[] =>
  sectionsFor('nessie', me, COPY, facts).tabs.map(({ key }) => key)

test('every section shows for a team that switched none off, and Channels and Docs always do', () => {
  assert.deepEqual(keys(meOf()), ['channels', 'comms', 'finance', 'projects', 'dev', 'knowledge', 'admin', 'search'])
  assert.deepEqual(keys(meOf({ sections: ['projects'] })), ['channels', 'projects', 'knowledge'])
})

test('a saved order wins, and a section it does not name follows it', () => {
  assert.deepEqual(keys(meOf({ sections: ['projects', 'admin'], order: ['admin', 'channels'] })),
    ['admin', 'channels', 'projects', 'knowledge'])
})

test('a shortcut needs a project the API still lists, and the Projects section', () => {
  const projects = [{ id: 'p1', name: 'Rocket', viewerCanWrite: false },
    { id: 'p2', name: 'Old', archivedAt: '2026-01-01' }]
  const order = ['project:p1', 'project:p2', 'project:p3']
  const { tabs } = sectionsFor('nessie', meOf({ order }), COPY, { projects })
  assert.deepEqual(tabs.filter(({ key }) => key.startsWith('project:')).map(({ title, path }) => [title, path]),
    [['Rocket', '/projects/p1']])
  assert.ok(keys(meOf({ order, sections: ['admin'] }), { projects }).every(key => !key.startsWith('project:')))
})

test('an address of a section that is switched off lands in Channels', () => {
  const { landing } = sectionsFor('nessie', meOf({ sections: ['projects'] }), COPY)
  assert.equal(landing('/projects/p1/board'), '/projects/p1/board')
  assert.equal(landing('/finance'), '/channels')
  assert.equal(landing('/family/lists'), '/channels')
  assert.equal(landing('/admin/people'), '/channels')
  assert.equal(landing('/alerts?unread=true'), '/alerts?unread=true')
  // A person's own settings, and the one trigger a conversation points at, do not need the Admin section.
  assert.equal(landing('/settings/profile'), '/settings/profile')
  // A required app is the person's own to connect.
  assert.equal(landing(`/settings/apps/${id(1)}`), `/settings/apps/${id(1)}`)
  assert.equal(landing(`/admin/automations/triggers/${id(1)}`), `/admin/automations/triggers/${id(1)}`)
  // Nobody can say which section this is, so the screen itself says that it is missing.
  assert.equal(landing('/no-such-page'), '/no-such-page')
})

test('only a section of this app that is switched off is refused, and a manager still opens People', () => {
  const me = meOf({ sections: ['projects'] })
  const { denies } = sectionsFor('nessie', me, COPY)
  for (const address of ['/finance', '/admin/people', '/admin/agents', '/comms/inbox?view=all']) {
    assert.equal(denies(address), true, address)
  }
  for (const address of ['/projects/p1', '/knowledge', '/alerts', '/alerts?unread=true',
    '/settings/profile', '/family/lists', '/no-such-page']) {
    assert.equal(denies(address), false, address)
  }
  const manager = sectionsFor('nessie', me, COPY, { managesPeople: true })
  assert.equal(manager.landing('/admin/people?invite=1'), '/admin/people?invite=1')
  assert.equal(manager.denies('/admin/agents'), true)
  assert.equal(sectionsFor('family', me, COPY).denies('/admin/people'), false)
})

test('an administrator without the Admin section does not enter it by a trigger', () => {
  const me = meOf({ sections: ['projects'] })
  const trigger = `/admin/automations/triggers/${id(1)}`
  assert.equal(sectionsFor('nessie', me, COPY).denies(trigger), false)
  const admin = { ...me, user: { ...me.user, roleIds: ['admin'] } }
  assert.equal(sectionsFor('nessie', admin, COPY).denies(trigger), true)
})

test('the server says who manages the people of a team, and no answer is not a no', async () => {
  const failed: unknown[] = []
  const ask = (status: number) => readManagesPeople(sessionOf(), path => {
    assert.equal(path, '/api/v1/identity/team/section-access?teamId=team-1')
    return Promise.resolve(answer({ data: {} }, status))
  }, error => { failed.push(error) })
  assert.deepEqual([await ask(200), await ask(403), await ask(503)], [true, false, null])
  assert.equal(failed.length, 1)
})

test('the projects are read only by somebody whose team has the section', async () => {
  const asked: string[] = []
  const request = (path: string): Promise<Response> => {
    asked.push(path)
    return Promise.resolve(answer([{ id: 'p1', name: 'Rocket', archivedAt: null }, { id: 7 }]))
  }
  assert.equal(await readNavigationFacts('nessie', sessionOf({ me: meOf({ sections: ['admin'] }) }), request), null)
  assert.deepEqual(asked, [])
  const facts = await readNavigationFacts('nessie', sessionOf({ me: meOf({ order: ['project:p1'] }) }), request)
  assert.deepEqual(facts, {
    projects: [{ id: 'p1', name: 'Rocket', archivedAt: null, avatarAttachmentId: null, avatarEmoji: null }],
  })
  assert.deepEqual(asked, ['/api/v1/tasks/projects'])
})

test('a hidden section keeps its place when the others are arranged, a project that is gone does not', () => {
  assert.deepEqual(orderToSave(['channels', 'finance', 'admin'], ['admin', 'channels']),
    ['admin', 'finance', 'channels'])
  assert.deepEqual(orderToSave(['project:gone', 'channels'], ['channels', 'search']), ['channels', 'search'])
  assert.deepEqual(orderToSave([], ['search', 'channels']), ['search', 'channels'])
})

test('a new order shows at once and ends as the server keeps it', async () => {
  const me = meOf()
  const learned: MeResponse[] = []
  const sent: unknown[] = []
  await saveSectionOrder((path, init) => {
    sent.push([path, init])
    return Promise.resolve(answer(meOf({ order: ['search', 'channels', 'admin'] })))
  }, me, ['search', 'channels'], next => { learned.push(next) })
  assert.deepEqual(sent, [['/api/auth/me/navigation-sections',
    { method: 'PATCH', body: { teamId: 'team-1', order: ['search', 'channels'] } }]])
  assert.deepEqual(learned.map(next => next.user.preferences?.navigationSections?.[next.context.teamId]),
    [['search', 'channels'], ['search', 'channels', 'admin']])
})

test('a refused order is an error with its code, and an answer about somebody else is not taken', async () => {
  const learned: MeResponse[] = []
  const learn = (next: MeResponse): void => { learned.push(next) }
  await assert.rejects(saveSectionOrder(() => Promise.resolve(answer({ code: 'UNKNOWN_SECTION' }, 422)),
    meOf(), ['search'], learn), (error: unknown) =>
    error instanceof ReadRefusedError && error.status === 422 && error.code === 'UNKNOWN_SECTION')
  assert.equal(learned.length, 1)
  await saveSectionOrder(() => Promise.resolve(answer(meOf({ user: 'grace' }))), meOf(), ['search'], learn)
  assert.ok(learned.every(next => next.user.id === 'ada'))
})

test('a parent opens the billing history from the family plan, and anybody else lands on the family home', () => {
  const address = '/admin/billing/invoices?billing_mode=live'
  const member = meOf()
  const parent = meOf({ extra: { user: { ...member.user, roleIds: ['admin'] } } })
  const landing = (me: MeResponse): string => sectionsFor('family', me, COPY).landing(address)
  assert.equal(landing(parent), address)
  assert.equal(landing(member), '/family')
})

test('the list behind More is a tab of its own, last, for whoever has sections in it', () => {
  const { tabs, barCount, landing } = sectionsFor('family', meOf(), COPY)
  assert.equal(tabs.at(-1)?.key, 'family-more')
  assert.ok(tabs.length - 1 > barCount)
  assert.equal(landing('/family/more'), '/family/more')
})
