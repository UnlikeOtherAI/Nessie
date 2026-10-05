import assert from 'node:assert/strict'
import test from 'node:test'

import type {
  AgentListingCounts,
  AgentListingSummary,
  AgentStoreMineRow,
} from '@nessie/schemas'

import {
  agentListingHref,
  agentPublishHref,
  agentStoreEmptyKind,
  agentStoreMatchTotal,
  agentStoreSubmissionHref,
  buildAgentStoreShelves,
  isAgentStoreSearchActive,
  listingCountParts,
  listingDetailTrust,
  listingInitials,
  listingTrust,
  shelfOffersShowAll,
  shelfVisibleListings,
  visibleAgentStoreShelves,
} from '../src/components/features/agent-store/agent-store-view.js'
import {
  comesWithRows,
  groupItems,
  isListingGroup,
  learnedSection,
  listingTabs,
} from '../src/components/features/agent-store/listing-view.js'
import { mineRowAction, mineRowState } from '../src/components/features/agent-store/mine-view.js'

/**
 * How the Agent Store arranges what the server sent. Every count in these
 * tests is an input: the screens shape, and never count or narrow themselves.
 */

const counts = (overrides: Partial<AgentListingCounts> = {}): AgentListingCounts => ({
  checklists: 0, documents: 0, examples: 0, lessons: 0, procedures: 0, schedules: 0, ...overrides,
})

const listing = (slug: string, category: AgentListingSummary['category']): AgentListingSummary => ({
  audience: 'global',
  avatarBackgroundColor: null,
  avatarUrl: null,
  category,
  counts: counts(),
  id: '10000000-0000-4000-8000-000000000001',
  installCount: null,
  installedHere: false,
  name: slug,
  publishedAt: null,
  publisherName: null,
  role: '',
  slug,
  status: 'listed',
  summary: '',
  version: 1,
})

test('addresses are built in one place and escape what they are given', () => {
  assert.equal(agentListingHref('refund desk'), '/admin/agent-store/refund%20desk')
  assert.equal(agentPublishHref('a/b'), '/admin/agents/a%2Fb/publish')
  assert.equal(agentStoreSubmissionHref('v1'), '/admin/advanced/agent-store-review/v1')
})

test('a trust mark follows the audience alone: only a public listing was read by staff', () => {
  assert.equal(listingTrust('global'), 'reviewed')
  assert.equal(listingTrust('organization'), 'organization')
  assert.equal(listingTrust('team'), 'team')
  assert.equal(listingTrust(null), 'none')
})

test('a public version nobody at Nessie has read is waiting, never "Reviewed"', () => {
  const read = { reviewedAt: '2026-10-04T08:55:00.000Z' }
  assert.equal(listingDetailTrust({ audience: 'global', checks: { reviewedAt: null } }), 'pending')
  assert.equal(listingDetailTrust({ audience: 'global', checks: read }), 'reviewed')
  // Narrower audiences are never read by staff, and say so through their own mark.
  assert.equal(listingDetailTrust({ audience: 'organization', checks: { reviewedAt: null } }), 'organization')
  assert.equal(listingDetailTrust({ audience: 'team', checks: { reviewedAt: null } }), 'team')
  assert.equal(listingDetailTrust({ audience: null, checks: { reviewedAt: null } }), 'none')
})

test('a card says what the agent knows in a fixed order and leaves zeros out', () => {
  assert.deepEqual(
    listingCountParts(counts({ documents: 3, examples: 1, lessons: 2, procedures: 3 })).map((part) => part.kind),
    ['procedures', 'examples', 'lessons', 'documents'],
  )
  assert.deepEqual(listingCountParts(counts({ lessons: 2 })), [{ count: 2, kind: 'lessons' }])
  // Checklists and schedules are not knowledge: with only those it is "Instructions only".
  assert.deepEqual(listingCountParts(counts({ checklists: 4, schedules: 1 })), [])
})

test('initials come from the first and last word, or the first two letters of one word', () => {
  assert.equal(listingInitials('Refund Desk'), 'RD')
  assert.equal(listingInitials('Release notes writer'), 'RW')
  assert.equal(listingInitials('triage'), 'TR')
  assert.equal(listingInitials('   '), '?')
})

test('a search of one character is not a search', () => {
  assert.equal(isAgentStoreSearchActive(' a '), false)
  assert.equal(isAgentStoreSearchActive('ab'), true)
})

test('shelves exist because the server counted them, in the order it sent, with its totals', () => {
  const shelves = buildAgentStoreShelves(
    [listing('one', 'support'), listing('two', 'support'), listing('three', 'sales')],
    [
      { category: 'sales', count: 40 },
      { category: 'support', count: 2 },
      { category: 'engineering', count: 14 },
      { category: 'writing', count: 0 },
    ],
  )
  assert.deepEqual(shelves.map((shelf) => [shelf.category, shelf.total, shelf.listings.length]), [
    ['sales', 40, 1],
    ['support', 2, 2],
    // A category whose page has not arrived is still a shelf.
    ['engineering', 14, 0],
  ])
  assert.deepEqual(visibleAgentStoreShelves(shelves, 'support').map((shelf) => shelf.category), ['support'])
  assert.equal(visibleAgentStoreShelves(shelves, null).length, 3)
  assert.equal(agentStoreMatchTotal([{ category: 'sales', count: 40 }, { category: 'support', count: 2 }]), 42)
})

test('"Show all" is offered when the server holds more than the shelf shows', () => {
  const [sales, support] = buildAgentStoreShelves(
    [listing('a', 'sales'), listing('b', 'sales'), listing('c', 'sales'), listing('d', 'support')],
    [{ category: 'sales', count: 3 }, { category: 'support', count: 1 }],
  )
  assert.ok(sales && support)
  assert.equal(shelfOffersShowAll(sales, 2), true)
  assert.equal(shelfOffersShowAll(sales, 4), false)
  assert.equal(shelfOffersShowAll(support, 2), false)
  assert.deepEqual(shelfVisibleListings(sales, 2, false).map((entry) => entry.slug), ['a', 'b'])
  assert.deepEqual(shelfVisibleListings(sales, 2, true).map((entry) => entry.slug), ['a', 'b', 'c'])
})

test('each kind of empty grid is told apart, most general first', () => {
  const base = { audience: 'all', category: null, query: '', totalVisible: 12 } as const
  assert.equal(agentStoreEmptyKind({ ...base, totalVisible: 0, query: 'refund' }), 'nothing')
  assert.equal(agentStoreEmptyKind({ ...base, query: 'zzzz', category: 'sales', audience: 'team' }), 'query')
  assert.equal(agentStoreEmptyKind({ ...base, category: 'sales', audience: 'team' }), 'category')
  assert.equal(agentStoreEmptyKind({ ...base, audience: 'team' }), 'team')
  assert.equal(agentStoreEmptyKind({ ...base, audience: 'global' }), 'global')
  assert.equal(agentStoreEmptyKind(base), 'nothing')
})

// ─── Yours ──────────────────────────────────────────────────────────────────

const mine = (overrides: Partial<AgentStoreMineRow> = {}): AgentStoreMineRow => ({
  agentId: '20000000-0000-4000-8000-000000000001',
  audience: null,
  avatarBackgroundColor: null,
  avatarUrl: null,
  name: 'Refund Desk',
  note: null,
  openVersion: null,
  role: '',
  slug: 'refund-desk',
  status: 'draft',
  updatedAt: '2026-10-05T00:00:00.000Z',
  version: null,
  ...overrides,
})

const open = (
  status: NonNullable<AgentStoreMineRow['openVersion']>['status'],
  toFix = 0,
  toDecide = 0,
): NonNullable<AgentStoreMineRow['openVersion']> => ({
  id: '30000000-0000-4000-8000-000000000001', number: 2, status, toDecide, toFix,
})

test('a row of Yours is its open version when there is one, the listing otherwise', () => {
  assert.equal(mineRowState(mine({ openVersion: open('preparing') })), 'preparing')
  assert.equal(mineRowState(mine({ openVersion: open('failed') })), 'failed')
  assert.equal(mineRowState(mine({ openVersion: open('draft', 3, 2) })), 'attention')
  assert.equal(mineRowState(mine({ openVersion: open('draft', 0, 1) })), 'attention')
  assert.equal(mineRowState(mine({ openVersion: open('draft') })), 'ready')
  assert.equal(mineRowState(mine({ openVersion: open('in_review') })), 'in_review')
  assert.equal(mineRowState(mine({ openVersion: open('changes_requested') })), 'changes_requested')
  // A listed agent with a new version open shows the version: that is what waits on the person.
  assert.equal(
    mineRowState(mine({ audience: 'global', openVersion: open('draft', 1), status: 'listed' })),
    'attention',
  )
  assert.equal(mineRowState(mine({ audience: 'global', status: 'listed' })), 'listed_global')
  assert.equal(mineRowState(mine({ audience: 'organization', status: 'listed' })), 'listed_organization')
  assert.equal(mineRowState(mine({ audience: 'team', status: 'listed' })), 'listed_team')
  assert.equal(mineRowState(mine({ status: 'withdrawn' })), 'withdrawn')
  assert.equal(mineRowState(mine({ status: 'removed' })), 'removed')
  assert.equal(mineRowState(mine({ note: 'A copy of an existing listing.' })), 'rejected')
  assert.equal(mineRowState(mine()), 'draft')
})

test('a row continues in the publish flow only while there is something to continue', () => {
  const attention = mine({ openVersion: open('draft', 1) })
  assert.deepEqual(mineRowAction(attention, mineRowState(attention)), {
    href: '/admin/agents/20000000-0000-4000-8000-000000000001/publish',
    kind: 'continue',
  })
  const waiting = mine({ openVersion: open('in_review') })
  assert.deepEqual(mineRowAction(waiting, mineRowState(waiting)), {
    href: '/admin/agent-store/refund-desk',
    kind: 'open',
  })
  // The agent it was published from is gone: there is no flow to continue in.
  const orphan = mine({ agentId: null, openVersion: open('draft') })
  assert.equal(mineRowAction(orphan, mineRowState(orphan)).kind, 'open')
})

// ─── A listing's page ───────────────────────────────────────────────────────

test('Manage is a tab only for somebody who may manage the listing', () => {
  assert.deepEqual(listingTabs({ manage: null }), ['about', 'inside', 'checks', 'versions'])
  assert.equal(listingTabs({
    manage: {
      canPublishVersion: true, canRemove: false, canWithdraw: true, installCount: 0,
      lastDecision: null, openVersion: null, sourceAgentId: null,
    },
  }).at(-1), 'manage')
})

test('"What it comes with" always names the instructions and leaves empty kinds out', () => {
  assert.deepEqual(comesWithRows(counts()), [{ count: null, group: 'instructions', kind: 'instructions' }])
  assert.deepEqual(
    comesWithRows(counts({ checklists: 1, examples: 1, procedures: 3 })).map((row) => [row.kind, row.group]),
    [
      ['instructions', 'instructions'],
      ['procedures', 'learned'],
      ['examples', 'learned'],
      ['checklists', 'checklists'],
    ],
  )
})

test('what it learned reads under three headings, templates with examples', () => {
  assert.equal(learnedSection({ memoryKind: 'procedure' }), 'procedures')
  assert.equal(learnedSection({ memoryKind: 'template' }), 'examples')
  assert.equal(learnedSection({ memoryKind: 'example' }), 'examples')
  assert.equal(learnedSection({ memoryKind: 'experience' }), 'lessons')
})

test('items are grouped in the one reading order, each group in its own order', () => {
  const grouped = groupItems([
    { kind: 'schedule', position: 9 },
    { kind: 'memory', position: 6 },
    { kind: 'working_rules', position: 2 },
    { kind: 'document', position: 4 },
    { kind: 'identity', position: 1 },
    { kind: 'document', position: 3 },
  ])
  assert.deepEqual(grouped.map((entry) => entry.group), ['instructions', 'documents', 'learned', 'schedules'])
  assert.deepEqual(grouped[0]?.items.map((item) => item.kind), ['identity', 'working_rules'])
  assert.deepEqual(grouped[1]?.items.map((item) => item.position), [3, 4])
})

test('the listing\'s own words are not a group a reader can open', () => {
  assert.equal(isListingGroup('instructions'), true)
  assert.equal(isListingGroup('listing'), false)
  assert.equal(isListingGroup(null), false)
})
