import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AgentStoreDraftBodySchema,
  type AgentStoreFinding,
  type AgentStoreInventory,
  type AgentStoreVersionItem,
} from '@nessie/schemas'

import { diffChanged, lineDiff } from '../src/components/features/agent-store/publish/line-diff.js'
import {
  findingKey,
  findingSentenceKey,
  firstItemToRead,
  groupPublishItems,
  initialPublishForm,
  itemRevision,
  orderFindings,
  publishDraftBody,
  publishFormProblems,
  publishItemMark,
  removedTotal,
  sharingCounts,
} from '../src/components/features/agent-store/publish/publish-view.js'

/**
 * The publish flow's shaping: what is ticked when it opens, the body that
 * starts a preparation, and how a prepared version's items and findings are
 * ordered. The gate itself is the server's and is not computed here.
 */

const id = (index: number): string => `50000000-0000-4000-8000-${String(index).padStart(12, '0')}`

const inventory = (overrides: Partial<AgentStoreInventory> = {}): AgentStoreInventory => ({
  checklists: [{ id: id(30), name: 'Triage', steps: 4 }],
  documents: [
    { defaultOn: true, folder: 'Procedures', id: id(1), refusal: null, role: 'procedure', selectable: true,
      title: 'Handle a refund', updatedAt: '2026-10-01T00:00:00.000Z' },
    { defaultOn: false, folder: null, id: id(2), refusal: null, role: 'knowledge', selectable: true,
      title: 'What a refund is', updatedAt: '2026-10-01T00:00:00.000Z' },
    // A row the server marked as default but not selectable is never ticked.
    { defaultOn: true, folder: null, id: id(3), refusal: 'private_source', role: 'experience', selectable: false,
      title: 'A dispute', updatedAt: '2026-10-01T00:00:00.000Z' },
  ],
  hasPicture: true,
  listing: {
    audience: 'organization', category: 'support', description: 'Answers refunds.', name: 'Refund Desk',
    role: 'Support specialist', showPublisher: true, summary: 'Handles refunds.',
  },
  memories: [
    { id: id(10), kind: 'procedure', learnedAt: '2026-10-01T00:00:00.000Z', text: 'Check the window.' },
    { id: id(11), kind: 'experience', learnedAt: '2026-10-01T00:00:00.000Z', text: 'A late refund.' },
  ],
  nextVersion: 1,
  organizationName: 'Northwind',
  schedules: [
    { cron: '0 8 * * 1-5', id: id(40), intervalMinutes: null, name: 'Sweep', refusal: null, selectable: true },
    { cron: null, id: id(41), intervalMinutes: 30, name: 'Watch', refusal: 'bound_here', selectable: false },
  ],
  staying: { files: 0, memories: 0, privateDocuments: 0 },
  teamName: 'Customer Support',
  ...overrides,
})

test('what is ticked when the screen opens: everything that can travel but knowledge and the picture', () => {
  const form = initialPublishForm(inventory(), ['team', 'organization'])
  assert.deepEqual([...form.selection.documentIds], [id(1)])
  assert.deepEqual([...form.selection.memoryIds], [id(10), id(11)])
  assert.deepEqual([...form.selection.checklistIds], [id(30)])
  assert.deepEqual([...form.selection.scheduleIds], [id(40)])
  assert.equal(form.selection.picture, false)
  assert.equal(form.selection.pictureAffirmed, false)
  assert.equal(form.audience, 'organization')
  assert.deepEqual(sharingCounts(form.selection), { checklists: 1, documents: 1, learned: 2, schedules: 1 })
})

test('an audience this person may not publish to is never the starting choice', () => {
  const listing = { ...inventory().listing, audience: 'global' as const }
  assert.equal(initialPublishForm(inventory({ listing }), ['team', 'organization']).audience, 'team')
  assert.equal(initialPublishForm(inventory({ listing }), ['team', 'organization', 'global']).audience, 'global')
})

test('the form says what is missing: words, a change note from version two, a picture\'s affirmation', () => {
  const form = initialPublishForm(inventory(), ['team'])
  assert.deepEqual(publishFormProblems(form, 1), [])
  assert.deepEqual(publishFormProblems(form, 2), ['changeNote'])
  const blank = { ...form, listing: { ...form.listing, description: ' ', name: '', summary: '' } }
  assert.deepEqual(publishFormProblems(blank, 1), ['name', 'summary', 'description'])
  const pictured = { ...form, selection: { ...form.selection, picture: true } }
  assert.deepEqual(publishFormProblems(pictured, 1), ['picture'])
  const affirmed = { ...form, selection: { ...form.selection, picture: true, pictureAffirmed: true } }
  assert.deepEqual(publishFormProblems(affirmed, 1), [])
})

test('the draft body is trimmed, passes the contract, and names a publisher only on a public listing', () => {
  const form = initialPublishForm(inventory(), ['team', 'organization', 'global'])
  const padded = {
    ...form,
    listing: { ...form.listing, changeNote: '  ', name: '  Refund Desk ', summary: ' Handles refunds. ' },
  }
  const body = publishDraftBody(padded)
  assert.equal(body.listing.name, 'Refund Desk')
  assert.equal(body.listing.summary, 'Handles refunds.')
  assert.equal(body.listing.changeNote, null)
  // The inventory remembered "show the publisher", but an organisation's own listing has no byline.
  assert.equal(body.audience, 'organization')
  assert.equal(body.showPublisher, false)
  assert.equal(AgentStoreDraftBodySchema.safeParse(body).success, true)
  assert.equal(publishDraftBody({ ...padded, audience: 'global' }).showPublisher, true)
  // An affirmation without a picture is not sent as one.
  const stray = { ...padded, selection: { ...padded.selection, picture: false, pictureAffirmed: true } }
  assert.equal(publishDraftBody(stray).selection.pictureAffirmed, false)
})

// ─── Step 2 ─────────────────────────────────────────────────────────────────

const finding = (
  findingId: string,
  requirement: AgentStoreFinding['requirement'],
  start: number,
  kept = false,
): AgentStoreFinding => ({
  decision: kept ? { byViewer: true, keptAt: '2026-10-05T00:00:00.000Z' } : null,
  detector: requirement === 'fix' ? 'link.external' : 'intent.concealment',
  end: start + 4,
  id: findingId,
  line: 1,
  match: null,
  requirement,
  start,
})

const versionItem = (
  index: number,
  kind: AgentStoreVersionItem['kind'],
  overrides: Partial<AgentStoreVersionItem> = {},
): AgentStoreVersionItem => ({
  canExclude: true,
  chars: 100,
  documentRole: null,
  edited: false,
  findings: [],
  folder: null,
  id: id(index),
  included: true,
  kind,
  memoryKind: null,
  position: index,
  removed: { links: 0, numbers: 0, organisations: 0, other: 0, people: 0 },
  state: 'checked',
  title: `Item ${String(index)}`,
  ...overrides,
})

test('a row\'s mark is the most pressing thing about it', () => {
  assert.equal(publishItemMark(versionItem(1, 'document', { included: false, state: 'pending' })), 'excluded')
  assert.equal(publishItemMark(versionItem(1, 'document', { state: 'pending' })), 'busy')
  assert.equal(publishItemMark(versionItem(1, 'document', { state: 'checking' })), 'busy')
  assert.equal(publishItemMark(versionItem(1, 'document', { state: 'unprepared' })), 'unprepared')
  assert.equal(
    publishItemMark(versionItem(1, 'document', { findings: [finding('a', 'decide', 0), finding('b', 'fix', 9)] })),
    'fix',
  )
  assert.equal(publishItemMark(versionItem(1, 'document', { findings: [finding('a', 'decide', 0)] })), 'decide')
  // A kept finding and a note are nothing left to do.
  const settled = [finding('a', 'decide', 0, true), finding('b', 'note', 9)]
  assert.equal(publishItemMark(versionItem(1, 'document', { findings: settled })), 'clean')
})

test('items read in the listing\'s group order, what needs fixing first within a group', () => {
  const groups = groupPublishItems([
    versionItem(9, 'schedule'),
    versionItem(5, 'document'),
    versionItem(6, 'document', { findings: [finding('a', 'fix', 0)] }),
    versionItem(7, 'document', { findings: [finding('b', 'decide', 0)] }),
    versionItem(2, 'working_rules'),
    versionItem(1, 'identity'),
    versionItem(0, 'listing'),
  ])
  assert.deepEqual(groups.map((entry) => entry.group), ['listing', 'instructions', 'documents', 'schedules'])
  assert.deepEqual(groups[2]?.items.map((item) => item.position), [6, 7, 5])
  // The first item worth a publisher's eyes is the one with something to fix.
  assert.equal(firstItemToRead(groups), id(6))
  assert.equal(firstItemToRead([]), null)
})

test('findings read most pressing first, then in the order of the text', () => {
  const ordered = orderFindings([
    finding('note', 'note', 1),
    finding('late-fix', 'fix', 40),
    finding('decide', 'decide', 2),
    finding('early-fix', 'fix', 3),
  ])
  assert.deepEqual(ordered.map((entry) => entry.id), ['early-fix', 'late-fix', 'decide', 'note'])
})

test('an item is read again whenever what the server says about it changes', () => {
  const base = versionItem(1, 'document', { findings: [finding('a', 'decide', 0)] })
  const revisions = new Set([
    itemRevision(base),
    itemRevision({ ...base, state: 'checking' }),
    itemRevision({ ...base, included: false }),
    itemRevision({ ...base, edited: true }),
    itemRevision({ ...base, findings: [finding('a', 'decide', 0, true)] }),
    itemRevision({ ...base, findings: [] }),
  ])
  assert.equal(revisions.size, 6)
  assert.equal(itemRevision(base), itemRevision({ ...base, title: 'Renamed', chars: 5 }))
})

test('a detector\'s sentence is found under a key the catalogue can hold', () => {
  assert.equal(findingKey('link.external'), 'link_external')
  assert.equal(findingKey('enc.zero-width'), 'enc_zero_width')
  assert.equal(findingKey('intent.credential-solicit'), 'intent_credential_solicit')
})

test('only the publisher is told a name is from "your organisation"', () => {
  assert.equal(findingSentenceKey('private.possible'), 'private_possible')
  assert.equal(findingSentenceKey('private.possible', 'reviewer'), 'private_possible_reviewer')
  assert.equal(findingSentenceKey('private.identifier', 'reader'), 'private_identifier_reader')
  // Every other sentence is a fact about the text and reads the same to anyone.
  assert.equal(findingSentenceKey('link.external', 'reader'), 'link_external')
  assert.equal(findingSentenceKey('intent.concealment', 'reviewer'), 'intent_concealment')
})

test('what was taken out is one number', () => {
  assert.equal(removedTotal({ links: 1, numbers: 2, organisations: 3, other: 4, people: 5 }), 15)
})

// ─── What changed ───────────────────────────────────────────────────────────

test('a line diff keeps what is shared and shows a changed line as removed then added', () => {
  const lines = lineDiff('# Title\n\nAsk Marek.\nDone.', '# Title\n\nAsk the manager.\nDone.')
  assert.deepEqual(lines, [
    { kind: 'same', text: '# Title' },
    { kind: 'same', text: '' },
    { kind: 'removed', text: 'Ask Marek.' },
    { kind: 'added', text: 'Ask the manager.' },
    { kind: 'same', text: 'Done.' },
  ])
  assert.equal(diffChanged(lines), true)
})

test('identical texts are not a change, whatever their line endings', () => {
  const lines = lineDiff('one\r\ntwo\rthree', 'one\ntwo\nthree')
  assert.equal(diffChanged(lines), false)
  assert.equal(lines.length, 3)
})

test('lines added at the end and removed at the start are both reported', () => {
  assert.deepEqual(lineDiff('a\nb', 'b\nc'), [
    { kind: 'removed', text: 'a' },
    { kind: 'same', text: 'b' },
    { kind: 'added', text: 'c' },
  ])
  assert.deepEqual(lineDiff('', 'new').map((line) => line.kind), ['removed', 'added'])
})

test('texts too large to align are shown whole, removed then added', () => {
  const before = Array.from({ length: 2100 }, (_, index) => `before ${String(index)}`).join('\n')
  const after = Array.from({ length: 2100 }, (_, index) => `after ${String(index)}`).join('\n')
  const lines = lineDiff(before, after)
  assert.equal(lines.length, 4200)
  assert.equal(lines[0]?.kind, 'removed')
  assert.equal(lines.at(-1)?.kind, 'added')
})
