import assert from 'node:assert/strict'
import test from 'node:test'
import { foldGroupName, joinT3ThreadGroups } from '../src/lib/t3-thread-groups'
import { resolveSection } from '../src/lib/recent-t3-sessions'
import { t3SnoozeChoices } from '../src/lib/local-datetime'

test('name-only groups join exactly one named id and use the newest member metadata', () => {
  const old = { group: { id: 'docs', name: 'Docs' }, updatedAt: '2026-12-11' }
  const newest = { group: { name: ' DOCS ', color: 'green' as const }, updatedAt: '2026-12-17' }
  assert.equal(foldGroupName(newest.group.name), 'docs')
  const joined = joinT3ThreadGroups([old, newest])
  assert.deepEqual(joined.get('id:docs')?.group, { ...newest.group, id: 'docs' })
  const ambiguous = joinT3ThreadGroups([old, newest, { ...old, group: { id: 'other', name: 'Docs' } }])
  assert.deepEqual([...ambiguous.keys()].sort(), ['id:docs', 'id:other', 'name:docs'])
})

test('archive and later snooze outrank settled and pinned', () => {
  const row = { id: 'one', title: 'Checkout', updatedAt: '2026-12-17T10:00:00Z', running: false,
    settled: true, pinned: true, snoozedUntil: '2026-12-18T09:00:00Z' }
  const now = Date.parse(row.updatedAt)
  assert.equal(resolveSection({ ...row, archived: true }, now), 'archived')
  assert.equal(resolveSection(row, now), 'snoozed')
  assert.equal(resolveSection(row, Date.parse(row.snoozedUntil)), 'settled')
  assert.equal(resolveSection({ ...row, snoozedUntil: null, settled: false }, now), 'pinned')
})

test('a Sunday snooze offers only one Monday morning', () => {
  const choices = t3SnoozeChoices(+new Date(2026, 11, 20, 15))
  assert.equal(choices.tomorrow, null)
  assert.equal(choices.monday, new Date(2026, 11, 21, 9).toISOString())
})
