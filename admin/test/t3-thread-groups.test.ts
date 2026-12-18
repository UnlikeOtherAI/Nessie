import assert from 'node:assert/strict'
import test from 'node:test'
import { foldGroupName, joinT3ThreadGroups, knownT3ThreadGroups, t3OpenGroups } from '../src/lib/t3-thread-groups'
import { partitionT3Sessions, resolveSection } from '../src/lib/recent-t3-sessions'
import { withT3OrganizeReplies, makeT3OrganizePatch, t3ReplyKey } from '../src/facades/executors/t3-organize-cache'
import { t3SnoozeChoices } from '../src/lib/local-datetime'

test('name-only groups stay separate from groups with stable ids', () => {
  const old = { group: { id: 'docs', name: 'Docs' }, updatedAt: '2026-12-11' }
  const newest = { group: { name: ' DOCS ', color: 'green' as const }, updatedAt: '2026-12-17' }
  assert.equal(foldGroupName(newest.group.name), 'docs')
  const joined = joinT3ThreadGroups([old, newest])
  assert.deepEqual(joined.get('id:docs')?.group, old.group)
  assert.deepEqual(joined.get('name:docs')?.group, newest.group)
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

const executorId = '20000000-0000-4000-8000-000000000001'
const environmentId = '21000000-0000-4000-8000-000000000001'
const row = { id: 'test', title: 'Title', updatedAt: '2026-12-17T10:00:00Z', running: false }
const list = { executorId, label: 'Maxis', available: true, enabled: true, serviceOnly: false,
  snapshot: { environmentId, rows: [row], more: false } }

test('open group shelves count attention and retain separate ids for the same name', () => {
  const one = { id: 'one', name: 'Docs' }
  const two = { id: 'two', name: 'Docs' }
  const partition = partitionT3Sessions([{ ...list, snapshot: { ...list.snapshot, rows: [
    { ...row, id: 'needs-you', group: two, status: 'approval' },
    { ...row, id: 'active', group: one },
    { ...row, id: 'archives', group: { id: 'archive', name: 'Old project' }, archived: true },
    row,
  ] } }], Date.parse(row.updatedAt))
  const opened = t3OpenGroups(partition, 'en')
  assert.deepEqual(opened.sections.map(section => [section.key, section.attention]), [['id:two', 1], ['id:one', 0]])
  assert.deepEqual(opened.loose.map(member => member.id), ['test'])
  assert.deepEqual(knownT3ThreadGroups(partition.all, 'en').map(group => group.id), ['one', 'two', 'archive'])
})

test('organize receipts preserve display metadata and yield to a fresh or expired snapshot', () => {
  const key = t3ReplyKey('team-1', executorId, row.id)
  const after = { ...row, title: 'Old reply title', updatedAt: '2035-01-01T00:00:00Z', pinned: true }
  const snapshot = { ...list, snapshotSequence: '10' }
  const patches = new Map([[key, makeT3OrganizePatch(after, '11', 1000)]])
  const overlaid = withT3OrganizeReplies(patches, 'team-1', [snapshot], 1100)[0]?.snapshot?.rows[0]
  assert.equal(overlaid?.pinned, true)
  assert.equal(overlaid?.title, row.title)
  assert.equal(overlaid?.updatedAt, row.updatedAt)
  assert.strictEqual(withT3OrganizeReplies(patches, 'team-1', [{ ...snapshot, snapshotSequence: '11' }], 1100)
    [0]?.snapshot?.rows[0], row)
  const legacy = new Map([[key, makeT3OrganizePatch(after, undefined, 1000)]])
  assert.strictEqual(withT3OrganizeReplies(legacy, 'team-1', [list], 21000)[0]?.snapshot?.rows[0], row)
})

test('an older pin or wake snapshot cannot undo a second action', () => {
  const key = t3ReplyKey('team-1', executorId, row.id)
  const delayed = { ...row, pinned: true, snoozedUntil: null }
  const intended = { ...row, pinned: false, snoozedUntil: '2027-01-01T00:00:00Z' }
  const patches = new Map([[key, makeT3OrganizePatch(intended, '12', 1_100)]])
  const snapshot = { ...list.snapshot!, rows: [delayed] }
  const read = (snapshotSequence: string) =>
    withT3OrganizeReplies(patches, 'team-1', [{ ...list, snapshot, snapshotSequence }], 1_200)[0]?.snapshot?.rows[0]
  assert.equal(read('11')?.pinned, false)
  assert.equal(read('10')?.snoozedUntil, intended.snoozedUntil)
  assert.strictEqual(read('12'), delayed)
  assert.equal(read('11')?.pinned, false)
})
