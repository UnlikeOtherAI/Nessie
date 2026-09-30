import assert from 'node:assert/strict'
import test from 'node:test'
import { screenBarFixtures } from '@nessie/screen-bar'
import { buildShellBar } from '../src/layouts/admin-shell/shell-bar'
import { performScreenBarAction, publishScreenBar, resetScreenBars } from '../src/navigation/screen-bar'

const row = (canBack = false, canForward = false, showAccount = true) => {
  const calls: string[] = []
  const published = buildShellBar('Example team', {
    items: screenBarFixtures['channels-root']!.items,
    handlers: { account: () => calls.push('account'), team: () => calls.push('team') },
  }, {
    showAccount, canBack, canForward,
    labels: { back: 'Back', forward: 'Forward', search: 'Search', help: 'Help' },
    onBack: () => calls.push('back'), onForward: () => calls.push('forward'),
    onSearch: () => calls.push('search'), onHelp: () => calls.push('help'),
  })
  return { calls, published }
}

test('tablet row declares history, root controls, search and help from one descriptor', () => {
  const { published } = row()
  assert.deepEqual(published.bar.leading, { kind: 'team', label: 'Example team' })
  assert.deepEqual(published.bar.items.map((item) => item.id), [
    'back', 'forward', 'recents', 'search', 'help', 'alerts', 'focus', 'account',
  ])
  assert.equal(published.bar.items.find((item) => item.id === 'alerts')?.badge, 3)
  assert.equal(published.bar.items.find((item) => item.id === 'focus')?.kind, 'focus')
})

test('live ledger state guards history taps and shares root handlers under the shell key', () => {
  resetScreenBars()
  const disabled = row()
  publishScreenBar('shell', 'row', disabled.published)
  performScreenBarAction('shell', 'back')
  performScreenBarAction('shell', 'forward')
  assert.deepEqual(disabled.calls, [])

  const enabled = row(true, true)
  publishScreenBar('shell', 'row', enabled.published)
  for (const id of ['back', 'forward', 'search', 'help', 'account', 'team']) {
    performScreenBarAction('shell', id)
  }
  assert.deepEqual(enabled.calls, ['back', 'forward', 'search', 'help', 'account', 'team'])
  resetScreenBars()
})

test('tablet account is absent outside the Channels menu page', () => {
  assert.ok(!row(false, false, false).published.bar.items.some((item) => item.kind === 'account'))
})
