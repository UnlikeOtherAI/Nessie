import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { join } from 'node:path'

import {
  DEFAULT_NATIVE_SHELL_PRESENTATION,
  isNativeShellPresentationMessage,
  nativeAttentionTotal,
  reduceNativeShellPresentation,
} from './native-shell-presentation'

test('native team presentation carries its public picture and clears invalid values', () => {
  const withTeam = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:team',
    name: 'Design',
    teamAvatarUrl: 'https://authentication.example/teams/design/avatar',
  })
  assert.equal(withTeam.teamName, 'Design')
  assert.equal(
    withTeam.teamAvatarUrl,
    'https://authentication.example/teams/design/avatar',
  )

  const cleared = reduceNativeShellPresentation(withTeam, {
    type: 'nessie:team',
    name: ' ',
    teamAvatarUrl: '',
  })
  assert.equal(cleared.teamName, null)
  assert.equal(cleared.teamAvatarUrl, null)
})

test('native team presentation keeps the avatar revision across the legacy message', () => {
  const uploaded = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:team',
    name: 'Design',
    teamAvatarUrl: 'https://authentication.example/teams/design/avatar',
    teamAvatarRevision: 2,
  })
  assert.equal(uploaded.teamAvatarRevision, 2)

  const legacy = reduceNativeShellPresentation(uploaded, {
    type: 'nessie:workspace',
    name: 'Design',
    workspaceAvatarUrl: 'https://authentication.example/teams/design/avatar',
  })
  assert.equal(legacy.teamAvatarRevision, 2)
})

test('native presentation normalizes per-section badge counts and sums an authoritative total', () => {
  const message = {
    type: 'nessie:attention',
    badges: { channels: 2.8, comms: 4, projects: -1, knowledge: 3, admin: 1 },
  }
  const next = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, message)
  assert.deepEqual(next.attentionBadges, { channels: 2, comms: 4, projects: 0, knowledge: 3, admin: 1, search: 0 })
  assert.equal(nativeAttentionTotal(message), 10)
})

// The admin does not post `nessie:attention` for every section yet — a
// missing `badges` object, and any section it omits, both read as 0 rather
// than being dropped or crashing the reducer.
test('native presentation defaults every section to 0 when badges is absent or incomplete', () => {
  const withoutBadges = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:attention',
  })
  assert.deepEqual(withoutBadges.attentionBadges, {
    channels: 0, comms: 0, projects: 0, knowledge: 0, admin: 0, search: 0,
  })
  assert.equal(nativeAttentionTotal({ type: 'nessie:attention' }), 0)

  const partial = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:attention',
    badges: { channels: 5 },
  })
  assert.deepEqual(partial.attentionBadges, {
    channels: 5, comms: 0, projects: 0, knowledge: 0, admin: 0, search: 0,
  })
})

test('native account focus mode is preserved from the web shell', () => {
  const focused = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:account',
    userFocusMode: true,
    userPresence: 'online',
  })

  assert.equal(focused.nativeAccount.focusModeEnabled, true)
  assert.equal(focused.nativeAccount.presence, 'online')
})

test('a theme records whether the page resolved the chrome palette itself', () => {
  const fromPage = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'theme',
    chromeSource: 'page',
    headerSurface: '#0b172a',
    headerText: '#ffffff',
  })
  assert.equal(fromPage.pageOwnsChrome, true)
  assert.equal(fromPage.phoneHeaderSurface, '#0b172a')
  assert.equal(fromPage.phoneHeaderText, '#ffffff')

  // An admin that predates the source field is a root-token read again.
  const legacy = reduceNativeShellPresentation(fromPage, { type: 'theme', headerSurface: '#f1e9dc' })
  assert.equal(legacy.pageOwnsChrome, false)
})

test('a theme carries the list the creation sheet floats over, and keeps it while unmounted', () => {
  // The admin reads these off the channels list itself (rgb from getComputedStyle).
  const withList = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'theme',
    chromeSource: 'page',
    listSurface: 'rgb(35, 38, 70)',
    listText: '#ffffff',
    listTextMuted: '#d5deea',
    surface: '#13223b',
  })
  assert.equal(withList.listSurface, 'rgb(35, 38, 70)')
  assert.equal(withList.listText, '#ffffff')
  assert.equal(withList.listTextMuted, '#d5deea')
  assert.equal(withList.chromeSurface, '#13223b')

  // A palette posted while no list is mounted says nothing about the list.
  const withoutList = reduceNativeShellPresentation(withList, { type: 'theme', surface: '#111827' })
  assert.equal(withoutList.listSurface, 'rgb(35, 38, 70)')
  assert.equal(withoutList.chromeSurface, '#111827')
})

test('Ticket is offered only once the admin says the person has a project', () => {
  assert.equal(DEFAULT_NATIVE_SHELL_PRESENTATION.creationOffersTicket, false)
  assert.equal(isNativeShellPresentationMessage({ type: 'nessie:creation-options' }), true)
  const offered = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:creation-options',
    ticket: true,
  })
  assert.equal(offered.creationOffersTicket, true)
  // Anything but a literal true — sign-out's false, a malformed value — hides it.
  assert.equal(
    reduceNativeShellPresentation(offered, { type: 'nessie:creation-options', ticket: false }).creationOffersTicket,
    false,
  )
  assert.equal(
    reduceNativeShellPresentation(offered, { type: 'nessie:creation-options' }).creationOffersTicket,
    false,
  )
})

test('an open web dialog stands the creation control down until it closes', () => {
  assert.equal(DEFAULT_NATIVE_SHELL_PRESENTATION.creationSuspended, false)
  const covered = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:creation-options',
    suspended: true,
    ticket: true,
  })
  assert.equal(covered.creationSuspended, true)
  assert.equal(covered.creationOffersTicket, true)
  // An admin that predates the field never hides the control.
  assert.equal(
    reduceNativeShellPresentation(covered, { type: 'nessie:creation-options', ticket: true }).creationSuspended,
    false,
  )
})

test('only presentation messages enter the native presentation reducer', () => {
  assert.equal(isNativeShellPresentationMessage({ type: 'theme' }), true)
  assert.equal(isNativeShellPresentationMessage({ type: 'nessie:team' }), true)
  assert.equal(isNativeShellPresentationMessage({ type: 'nessie:route' }), false)
  assert.equal(
    reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, { type: 'nessie:route' }),
    DEFAULT_NATIVE_SHELL_PRESENTATION,
  )
})

test('the WebView leaves pull-to-refresh to the admin page', () => {
  const source = readFileSync(join(process.cwd(), 'src', 'components', 'MobileAdminWebView.tsx'), 'utf8')
  assert.match(source, /pullToRefreshEnabled=\{false\}/)
})

test('a retired list column takes down chrome the previous section pinned', () => {
  const pinned = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:list-column',
    left: 0,
    right: 320,
    section: 'channels',
  })
  assert.equal(pinned.listColumn?.section, 'channels')

  const comms = reduceNativeShellPresentation(pinned, {
    type: 'nessie:list-column',
    left: 0,
    right: 260,
    section: 'comms',
  })
  assert.equal(comms.listColumn?.section, 'comms')

  // A route without a column retires the one that was there. The
  // rect it carries is inert; refusing the message for its width left the iPad
  // drawing the channels creation control over every other section.
  const retired = reduceNativeShellPresentation(pinned, {
    type: 'nessie:list-column',
    left: 0,
    right: 0,
    section: null,
  })
  assert.equal(retired.listColumn, null)
})

test('a list column that claims a section still has to report a real rect', () => {
  const pinned = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:list-column',
    left: 0,
    right: 320,
    section: 'channels',
  })

  for (const malformed of [
    { type: 'nessie:list-column', left: 40, right: 40, section: 'projects' },
    { type: 'nessie:list-column', left: 0, right: Number.NaN, section: 'projects' },
    { type: 'nessie:list-column', left: 0, right: 320, section: 'feedback' },
  ]) {
    assert.deepEqual(
      reduceNativeShellPresentation(pinned, malformed),
      pinned,
      `expected ${JSON.stringify(malformed)} to be refused`,
    )
  }
})


// The admin reports the reader's unread alerts on the toolbar state, for a
// native bell's badge. An admin that predates the field sends none, and a
// malformed value is no badge rather than one nobody can explain.
test('toolbar state carries the unread alerts count, defensively', () => {
  const withAlerts = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:toolbar-state',
    canBack: true,
    canForward: false,
    recentOpen: false,
    unreadAlerts: 3,
  })
  assert.deepEqual(withAlerts.toolbarState, {
    canBack: true,
    canForward: false,
    recentOpen: false,
    unreadAlerts: 3,
  })

  for (const unreadAlerts of [undefined, -2, Number.NaN]) {
    const state = reduceNativeShellPresentation(withAlerts, {
      type: 'nessie:toolbar-state',
      canBack: true,
      ...(unreadAlerts === undefined ? {} : { unreadAlerts }),
    })
    assert.equal(state.toolbarState.unreadAlerts, 0, String(unreadAlerts))
  }
})
