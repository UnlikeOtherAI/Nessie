import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { join } from 'node:path'

import {
  createDocumentPalette,
  DEFAULT_NATIVE_SHELL_PRESENTATION,
  isNativeShellPresentationMessage,
  nativeAttentionTotal,
  reduceNativeShellPresentation,
  restoreNativeShellPresentation,
  shouldAcceptPresentationMessage,
  shouldPersistStartupTheme,
  startupThemeSnapshot,
} from './native-shell-presentation'

test('a theme switch replaces the open chat palette', () => {
  const light = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'theme', chatColors: { surface: '#fffafa', selection: '#f2dde6' },
  })
  assert.equal(light.chatColors?.surface, '#fffafa')
  const dark = reduceNativeShellPresentation(light, {
    type: 'theme', chatColors: { surface: '#281d23', selection: '#473344' },
  })
  assert.deepEqual(dark.chatColors, { surface: '#281d23', selection: '#473344' })
})

test('native team presentation carries its public picture and clears invalid values', () => {
  const withTeam = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:team',
    name: 'Design', teamContextId: 'design',
    teamAvatarUrl: 'https://authentication.example/teams/design/avatar',
  })
  assert.equal(withTeam.teamName, 'Design')
  assert.equal(withTeam.teamContextId, 'design')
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

test('native team presentation carries and replaces the avatar revision', () => {
  const uploaded = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:team', name: 'Design', teamAvatarRevision: 2,
  })
  assert.equal(uploaded.teamAvatarRevision, 2)
  assert.equal(reduceNativeShellPresentation(uploaded, {
    type: 'nessie:team', name: 'Design', teamAvatarRevision: 3,
  }).teamAvatarRevision, 3)
  assert.equal(isNativeShellPresentationMessage({ type: 'nessie:workspace' }), false)
  assert.equal(isNativeShellPresentationMessage({ type: 'nessie:toolbar-state' }), false)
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

test('a page says whether the open layer is its own, and one that does not leaves that open', () => {
  assert.equal(DEFAULT_NATIVE_SHELL_PRESENTATION.webDialogOpen, null)
  const read = (dialog?: boolean) => reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:creation-options', suspended: true, dialog,
  }).webDialogOpen
  assert.deepEqual([read(true), read(false), read()], [true, false, null])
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

test('atomic theme applies background and focus mode and avoids redundant updates', () => {
  const first = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'theme',
    chromeSource: 'page',
    background: '#562d57',
    focusModeEnabled: true,
    headerSurface: '#3d123e',
    headerText: '#fbf0fd',
    listSurface: '#562d57',
    chatColors: { surface: '#ffffff', text: '#1d1d1d' },
  })
  assert.equal(first.background, '#562d57')
  assert.equal(first.nativeAccount.focusModeEnabled, true)
  assert.equal(first.phoneHeaderSurface, '#3d123e')

  const duplicateTheme = reduceNativeShellPresentation(first, {
    type: 'theme',
    chromeSource: 'page',
    background: '#562d57',
    focusModeEnabled: true,
    headerSurface: '#3d123e',
    headerText: '#fbf0fd',
    listSurface: '#562d57',
    chatColors: { surface: '#ffffff', text: '#1d1d1d' },
  })
  assert.equal(duplicateTheme, first)
  assert.equal(reduceNativeShellPresentation(first, { type: 'bg', color: '#562d57' }), first)
})

test('a document changes the chrome only with its own palette, or as the sign-in page', () => {
  const navy = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'theme', chromeSource: 'page', headerSurface: '#0b172a',
  })
  const root = { type: 'theme', headerSurface: '#ffffff' }
  const palette = createDocumentPalette()

  // The route is known before the admin's chrome is drawn, and can be the last document's.
  palette.documentStarted()
  assert.equal(palette.accepts(navy, root, null), false)
  assert.equal(palette.accepts(navy, root, '/channels'), false)
  assert.equal(palette.accepts(navy, { type: 'bg', color: '#ffffff' }, '/channels'), false)
  assert.equal(palette.accepts(navy, { type: 'nessie:team', name: 'Team' }, '/channels'), true)
  assert.equal(palette.accepts(navy, { ...root, chromeSource: 'page' }, '/channels'), true)
  assert.deepEqual(palette.takeRefused(), [])
  assert.equal(palette.accepts(navy, { type: 'bg', color: '#0b172a' }, '/channels'), true)

  // The page takes its chrome away while it opens another team, and brings it back with that team.
  assert.equal(palette.accepts(navy, root, '/channels'), false)
  assert.equal(palette.accepts(navy, { type: 'bg', color: '#ffffff' }, '/channels'), false)
  assert.equal(palette.accepts(navy, { ...root, chromeSource: 'page' }, '/channels'), true)
  assert.deepEqual(palette.takeRefused(), [])

  // Signing out hands back the root's colours too, before the route says so: they count once it does.
  assert.equal(palette.accepts(navy, root, '/channels'), false)
  assert.deepEqual(palette.takeRefused(), [root])

  // A session that ended while the document was away opens sign-in instead.
  palette.documentStarted()
  assert.equal(palette.accepts(navy, { ...root, headerSurface: '#eeeeee' }, '/channels'), false)
  assert.equal(palette.accepts(navy, root, '/channels'), false)
  assert.equal(palette.accepts(navy, { type: 'bg', color: '#ffffff' }, '/channels'), false)
  assert.deepEqual(palette.takeRefused(), [root, { type: 'bg', color: '#ffffff' }])
  assert.equal(palette.accepts(navy, root, '/login'), true)
})

test('blocks provisional root theme/bg during cold launch and snapshots pure visual tokens', () => {
  const cached = reduceNativeShellPresentation(
    reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
      type: 'nessie:team',
      name: 'UnlikeOtherAI',
      teamAvatarUrl: 'https://example.com/team.png',
    }),
    {
      type: 'theme',
      chromeSource: 'page',
      background: '#562d57',
      headerSurface: '#3d123e',
      headerText: '#fbf0fd',
      listSurface: '#562d57',
      listText: '#fbf0fd',
      listTextMuted: '#e7d6ee',
      chatColors: { surface: '#ffffff', text: '#1d1d1d' },
    },
  )

  assert.equal(
    shouldAcceptPresentationMessage(cached, { type: 'theme', headerSurface: '#f4f5f7' }, { currentPath: null }),
    false,
  )
  assert.equal(
    shouldAcceptPresentationMessage(cached, { type: 'bg', color: '#ffffff' }, { currentPath: null }),
    false,
  )
  assert.equal(
    shouldAcceptPresentationMessage(
      cached,
      { type: 'theme', chromeSource: 'page', headerSurface: '#0b172a' },
      { currentPath: null },
    ),
    true,
  )
  assert.equal(
    shouldAcceptPresentationMessage(cached, { type: 'theme', headerSurface: '#ffffff' }, { currentPath: '/login' }),
    true,
  )

  const snapshot = startupThemeSnapshot(cached)
  assert.equal(snapshot.type, 'theme')
  assert.equal(snapshot.chromeSource, 'page')
  assert.equal(snapshot.background, '#562d57')
  assert.equal(snapshot.headerSurface, '#3d123e')
  assert.equal(snapshot.listSurface, '#562d57')
  assert.equal('name' in snapshot, false)
  assert.equal('userName' in snapshot, false)
  assert.equal('teamAvatarUrl' in snapshot, false)

  const counting = { type: 'nessie:attention', badges: { channels: 6 } }
  const counted = reduceNativeShellPresentation(cached, counting)
  const restored = restoreNativeShellPresentation(
    DEFAULT_NATIVE_SHELL_PRESENTATION, JSON.parse(JSON.stringify(startupThemeSnapshot(counted))))
  assert.equal(restored.attentionBadges.channels, 6)
  assert.equal(restored.background, '#562d57')
  const signedIn = { authGate: false, currentPath: '/channels' }
  assert.equal(shouldPersistStartupTheme(cached, counted, counting, signedIn), true)
  assert.equal(shouldPersistStartupTheme(counted, counted, counting, signedIn), false)

  const offering = { type: 'nessie:creation-options', ticket: true, project: false }
  const offered = reduceNativeShellPresentation(cached, offering)
  const reopened = restoreNativeShellPresentation(
    DEFAULT_NATIVE_SHELL_PRESENTATION, JSON.parse(JSON.stringify(startupThemeSnapshot(offered))))
  assert.deepEqual([reopened.creationOffersTicket, reopened.creationOffersProject], [true, false])
  assert.equal(shouldPersistStartupTheme(cached, offered, offering, signedIn), true)
  assert.equal(shouldPersistStartupTheme(offered, offered, offering, signedIn), false)

  assert.equal(
    shouldPersistStartupTheme(cached, cached, { type: 'theme', chromeSource: 'page' }, {
      authGate: true,
      currentPath: '/login',
    }),
    false,
  )
  assert.equal(
    shouldPersistStartupTheme(cached, cached, { type: 'theme', headerSurface: '#f4f5f7' }, {
      authGate: false,
      currentPath: '/channels',
    }),
    false,
  )
  assert.equal(
    shouldPersistStartupTheme(cached, cached, { type: 'theme', chromeSource: 'page' }, {
      authGate: false,
      currentPath: '/channels',
    }),
    true,
  )
})
