import assert from 'node:assert/strict'
import test from 'node:test'
import { hasBackAction, resolveBack } from '../src/navigation/back'
import {
  menuReturnState,
  menuRootState,
  menuSelectionHistory,
  readMenuRootHold,
} from '../src/navigation/menu-return'
import { canGoBack, canGoForward, lastPathInSection, resolveSectionTarget } from '../src/navigation/history'
import {
  __resetStackTransitionState,
  beginStackTransition,
  isStackTransitioning,
  whenStackSettled,
} from '../src/navigation/transition-state'
import {
  createPhoneHistoryLedger,
  recordPhoneHistory,
} from '../src/navigation/phone-navigation-ledger'

const ledgerOf = (paths: string[]) => {
  let ledger = createPhoneHistoryLedger('k0', paths[0] ?? '/channels')
  paths.slice(1).forEach((path, index) => {
    ledger = recordPhoneHistory(ledger, 'PUSH', `k${index + 1}`, path)
  })
  return ledger
}

test('journal Back returns to its report origin or restores pinned history on a cold link', () => {
  const pathname = '/finance/live/general-ledger/journals/j1'
  const historyQuery = '?accountId=a1&from=2026-02-01&until=2026-02-28&before=13&throughSequence=15'
  const report = '/finance/live/cash/reports'
  const reportQuery = '?view=accounting&from=2026-02-01&until=2026-02-28&throughSequence=15&statement=profit_and_loss&account=a1'
  assert.deepEqual(resolveBack({ pathname, owners: null,
    ledger: ledgerOf([report + reportQuery, pathname + '?throughSequence=15']),
  }), { kind: 'route', label: 'Back', mode: 'pop', to: report, swipeable: true })
  assert.deepEqual(resolveBack({ pathname, owners: null, ledger: ledgerOf([pathname + historyQuery]),
  }), { kind: 'route', label: 'Back', mode: 'replace',
    to: '/finance/live/general-ledger/history' + historyQuery, swipeable: true })
})

test('an active owner wins Back and carries its swipeability', () => {
  const owner = { active: true, id: 'editor', label: 'Back from page editor', onBack: () => {}, swipeable: false }
  const action = resolveBack({
    pathname: '/knowledge-base/spaces/s1',
    owners: { active: owner, activeIds: ['editor'] },
    ledger: ledgerOf(['/knowledge-base', '/knowledge-base/spaces/s1']),
  })
  assert.equal(action?.kind, 'owner')
  assert.equal(action?.label, 'Back from page editor')
  assert.equal(action?.swipeable, false)
})

test('an owner without a swipeable flag is swipeable', () => {
  const owner = { active: true, id: 'sheet', label: 'Close attachments', onBack: () => {} }
  const action = resolveBack({ pathname: '/channels/c1', owners: { active: owner, activeIds: ['sheet'] }, ledger: null })
  assert.equal(action?.swipeable, true)
})

test('route Back pops when the previous entry is the parent, else replaces', () => {
  const popped = resolveBack({
    pathname: '/channels/c1',
    owners: { active: null, activeIds: [] },
    ledger: ledgerOf(['/channels', '/channels/c1']),
  })
  assert.deepEqual(popped, {
    kind: 'route', label: 'Back to Channels', mode: 'pop', to: '/channels', swipeable: true,
  })

  const replaced = resolveBack({
    pathname: '/channels/c1',
    owners: null,
    ledger: ledgerOf(['/channels/c1']),
  })
  assert.equal(replaced?.kind, 'route')
  assert.equal(replaced?.mode, 'replace')
  assert.equal(replaced?.to, '/channels')
})

test('a conversation selected from the tree returns straight to its menu', () => {
  const pathname = '/channels/c1/threads/t1'
  const state = menuReturnState()
  for (const prior of ['/admin/agents/a1', '/channels/c1', '/channels/c2/threads/t2']) {
    assert.deepEqual(resolveBack({
      pathname, state, owners: null, ledger: ledgerOf([prior, pathname]),
    }), {
      kind: 'route', label: 'Back to Channels', mode: 'replace', to: '/channels', swipeable: true,
    })
  }
  assert.deepEqual(resolveBack({
    pathname, state, owners: null, ledger: ledgerOf(['/channels', pathname]),
  }), {
    kind: 'route', label: 'Back to Channels', mode: 'pop', to: '/channels', swipeable: true,
  })
  assert.equal(resolveBack({ pathname, state: null, owners: null, ledger: null })?.to, '/channels/c1')
})

test('native chat Back pops to the same-section caller only when its ledger key matches', () => {
  const pathname = '/channels/c1/threads/t1/replies/m1'
  const ledger = ledgerOf(['/channels', '/threads?view=unread', pathname + '?message=m2'])
  assert.deepEqual(resolveBack({
    pathname, ledger, owners: null, state: { interfaceChatOriginKey: 'k1' },
  }), {
    kind: 'route', label: 'Back', mode: 'pop', to: '/threads', swipeable: true,
  })
  const stale = resolveBack({
    pathname, ledger, owners: null, state: { interfaceChatOriginKey: 'k0' },
  })
  assert.deepEqual(stale, {
    kind: 'route', label: 'Back to conversation', mode: 'replace', to: '/channels/c1?message=m2', swipeable: true,
  })
})

test('menu selections put the menu immediately behind the destination in browser history', () => {
  assert.equal(menuSelectionHistory('/channels', '/admin', '/channels'), 'replace-root-then-push')
  assert.equal(menuSelectionHistory('/channels', '/admin', '/channels', menuRootState()), 'push')
  assert.equal(menuSelectionHistory('/comms', '/admin', '/comms'), 'push')
  assert.equal(menuSelectionHistory('/channels/c1', '/channels', '/channels'), 'replace')
  assert.equal(menuSelectionHistory('/channels/c1', '/channels/c2', '/channels'), 'replace-root-then-push')
  assert.equal(menuSelectionHistory('/admin/agents', null, '/channels'), 'replace-root-then-push')
  assert.equal(readMenuRootHold(menuRootState()), true)
  assert.equal(readMenuRootHold(null), false)
})

test('cold Clients detail Back retains only linkable Inbox filters', () => {
  const cold = resolveBack({
    pathname: '/comms/conversations/c1',
    owners: null,
    ledger: ledgerOf(['/comms/conversations/c1?search=why?&view=mine&state=needs_reply&ignored=secret']),
  })
  assert.equal(cold?.mode, 'replace')
  assert.equal(cold?.to, '/comms/inbox?view=mine&state=needs_reply&search=why%3F')

  const nested = resolveBack({
    pathname: '/comms/conversations/c1/client',
    owners: null,
    ledger: ledgerOf(['/comms/conversations/c1/client?view=mine&endpoint=e1']),
  })
  assert.equal(nested?.to, '/comms/conversations/c1?view=mine&endpoint=e1')
})

test('an origin screen pops to the real predecessor and says only "Back"', () => {
  const popped = resolveBack({
    pathname: '/alerts',
    owners: null,
    ledger: ledgerOf(['/channels', '/channels/c1', '/alerts']),
  })
  assert.deepEqual(popped, { kind: 'route', label: 'Back', mode: 'pop', to: '/channels/c1', swipeable: true })

  // A cold deep link falls back to the declared parent, and names it.
  const cold = resolveBack({ pathname: '/alerts', owners: null, ledger: ledgerOf(['/alerts']) })
  assert.deepEqual(cold, {
    kind: 'route', label: 'Back to Channels', mode: 'replace', to: '/channels', swipeable: true,
  })

  // A Your settings page is opened from the avatar menu anywhere, so it pops
  // to wherever the reader was, and names its own list only on a cold link.
  const profile = resolveBack({
    pathname: '/settings/profile',
    owners: null,
    ledger: ledgerOf(['/channels', '/channels/c1', '/settings/profile']),
  })
  assert.deepEqual(profile, { kind: 'route', label: 'Back', mode: 'pop', to: '/channels/c1', swipeable: true })
  const coldProfile = resolveBack({ pathname: '/settings/profile', owners: null, ledger: ledgerOf(['/settings/profile']) })
  assert.deepEqual(coldProfile, {
    kind: 'route', label: 'Back to Your settings', mode: 'replace', to: '/settings', swipeable: true,
  })

  // Usage and limits is an Admin page like its neighbours: Back returns to the
  // Admin list whether the reader came from it or a budget alert opened it.
  const usage = resolveBack({ pathname: '/admin/usage', owners: null, ledger: ledgerOf(['/admin', '/admin/usage']) })
  assert.deepEqual(usage, { kind: 'route', label: 'Back to Admin', mode: 'pop', to: '/admin', swipeable: true })
  assert.equal(resolveBack({ pathname: '/admin/usage', owners: null, ledger: null })?.to, '/admin')
})

test('a root has no Back action', () => {
  assert.equal(resolveBack({ pathname: '/channels', owners: null, ledger: ledgerOf(['/channels']) }), null)
  assert.equal(hasBackAction({ pathname: '/projects', owners: null, ledger: null }), false)
  assert.equal(hasBackAction({ pathname: '/projects/p1', owners: null, ledger: null }), true)
})

test('history reads come from the ledger, not a private counter', () => {
  let ledger = ledgerOf(['/channels', '/channels/c1', '/projects'])
  assert.equal(canGoBack(ledger), true)
  assert.equal(canGoForward(ledger), false)
  ledger = recordPhoneHistory(ledger, 'POP', 'k1', '/channels/c1')
  assert.equal(canGoForward(ledger), true)
  assert.equal(canGoBack(ledger), true)
  ledger = recordPhoneHistory(ledger, 'POP', 'k0', '/channels')
  assert.equal(canGoBack(ledger), false)
})

test('a section tab returns to the last place visited in that section this session', () => {
  const ledger = ledgerOf([
    '/channels', '/admin/agents', '/admin/agents/a1?tab=access', '/settings/profile', '/channels/c2',
  ])
  // Your settings lights no rail item, so it is never the Admin tab's memory.
  assert.equal(lastPathInSection(ledger, 'admin'), '/admin/agents/a1?tab=access')
  assert.equal(lastPathInSection(ledger, 'channels'), '/channels/c2')
  assert.equal(lastPathInSection(ledger, 'knowledge'), null)
  assert.equal(resolveSectionTarget(ledger, 'knowledge', '/knowledge-base'), '/knowledge-base')
  assert.equal(resolveSectionTarget(ledger, 'admin', '/admin'), '/admin/agents/a1?tab=access')
})

test('the transition signal counts in-flight transitions and releases waiters on settle', async () => {
  __resetStackTransitionState()
  assert.equal(isStackTransitioning(), false)
  await whenStackSettled()

  const endFirst = beginStackTransition()
  const endSecond = beginStackTransition()
  assert.equal(isStackTransitioning(), true)
  let settled = false
  void whenStackSettled().then(() => { settled = true })
  endFirst()
  endFirst()
  await Promise.resolve()
  assert.equal(settled, false, 'one transition still runs')
  endSecond()
  await Promise.resolve()
  assert.equal(settled, true)
  assert.equal(isStackTransitioning(), false)
})

test('a cross-section push says only "Back" and pops to its origin', () => {
  const action = resolveBack({
    pathname: '/channels/c1',
    owners: null,
    ledger: ledgerOf(['/projects', '/projects/p1', '/channels/c1']),
  })
  assert.deepEqual(action, { kind: 'route', label: 'Back', mode: 'pop', to: '/projects/p1', swipeable: true })
})
