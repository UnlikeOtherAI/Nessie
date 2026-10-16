import assert from 'node:assert/strict'
import test from 'node:test'
import { parseScreenBar } from '@nessie/screen-bar'
import { buildShellItems, shellItemsForRoot } from '../src/layouts/admin-shell/shell-items'
import { toPublishedBar } from '../src/components/shared/screen-bar-actions'

const events: string[] = []
const shell = buildShellItems({
  labels: {
    recents: 'Recent channels', alerts: 'Alerts', account: 'Account menu', focus: 'Focus',
    emptyRecents: 'No recent channels', directMessageTitle: 'Direct message',
    groupConversationTitle: 'Group conversation',
  },
  recents: [
    { id: 'room', label: 'Room' },
    { id: 'group', label: 'Group conversation', defaultTitleKind: 'group_conversation' },
  ], unreadCount: 4, focusEnabled: true, focusUpdating: false,
  onNavigate: (path) => { events.push(path) }, onToggleFocus: () => { events.push('focus') },
  onAccount: () => { events.push('account') }, onTeam: (left) => { events.push(`team:${left}`) },
})

test('only the Channels root declares Focus and account', () => {
  assert.deepEqual(shellItemsForRoot('/channels'), ['recents', 'alerts', 'focus', 'account'])
  for (const root of ['/comms', '/admin', '/settings', '/knowledge', '/projects', '/search', '/dashboards']) {
    assert.deepEqual(shellItemsForRoot(root), ['recents', 'alerts'])
  }
  const published = toPublishedBar({ title: 'Channels', leading: { kind: 'team', label: 'Team' },
    onBack: null, navigate: () => undefined }, shell)
  assert.ok(parseScreenBar(published.bar))
  assert.equal(published.bar.items.find((item) => item.id === 'alerts')?.badge, 4)
  assert.equal(published.bar.items.find((item) => item.id === 'account')?.icon, null)
  const recents = published.bar.items.find((item) => item.id === 'recents')
  assert.equal(recents?.kind, 'menu')
  if (recents?.kind === 'menu') {
    assert.equal(recents.entries.find((item) => item.id === 'group')?.label, 'Group conversation')
  }
})

test('shell handlers retain navigation, Focus and menu ownership in the web', () => {
  events.length = 0
  shell.handlers.recents?.('room')
  shell.handlers.recents?.('unknown')
  shell.handlers.alerts?.()
  shell.handlers.focus?.()
  shell.handlers.account?.()
  shell.handlers.team?.('42')
  assert.deepEqual(events, ['/channels/room', '/alerts', 'focus', 'account', 'team:42'])
})
