import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_NATIVE_SHELL_PRESENTATION,
  reduceNativeShellPresentation,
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

test('badge counts are whole and never below zero', () => {
  const next = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:attention',
    badges: { channels: 2.8, comms: 4, projects: -1, knowledge: 3, admin: 1 },
  })
  assert.deepEqual(next.attentionBadges, { channels: 2, comms: 4, projects: 0, knowledge: 3, admin: 1, search: 0 })
})

test('a section the core counts nothing for has no badge', () => {
  const withoutBadges = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:attention',
  })
  assert.deepEqual(withoutBadges.attentionBadges, {
    channels: 0, comms: 0, projects: 0, knowledge: 0, admin: 0, search: 0,
  })

  const partial = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:attention',
    badges: { channels: 5 },
  })
  assert.deepEqual(partial.attentionBadges, {
    channels: 5, comms: 0, projects: 0, knowledge: 0, admin: 0, search: 0,
  })
})

// A family's session sends its own two tab numbers beside the work's, and only while it is that family's.
test('a family tab keeps its own number when the core counts one', () => {
  const next = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:attention',
    badges: { channels: 1, 'family-home': 3, 'family-chat': 5.9 },
  })
  assert.deepEqual(next.attentionBadges, {
    channels: 1, comms: 0, projects: 0, knowledge: 0, admin: 0, search: 0, 'family-home': 3, 'family-chat': 5,
  })
  // A reset, as when the person or the team changed, drops them.
  const reset = reduceNativeShellPresentation(next, { type: 'nessie:attention', badges: {} })
  assert.equal('family-home' in reset.attentionBadges, false)
  assert.equal('family-chat' in reset.attentionBadges, false)
})

test('the shell knows the colours of a theme from its own', () => {
  assert.equal(DEFAULT_NATIVE_SHELL_PRESENTATION.themed, false)
  const themed = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'theme', headerSurface: '#0b172a', headerText: '#ffffff',
  })
  assert.equal(themed.themed, true)
  assert.equal(themed.phoneHeaderSurface, '#0b172a')
  assert.equal(themed.phoneHeaderText, '#ffffff')
  // A count says nothing about colours.
  assert.equal(reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:attention',
  }).themed, false)
})

test('a theme carries the list the creation sheet floats over, and one without it keeps the last', () => {
  const withList = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'theme',
    listSurface: 'rgb(35, 38, 70)',
    listText: '#ffffff',
    listTextMuted: '#d5deea',
    surface: '#13223b',
  })
  assert.equal(withList.listSurface, 'rgb(35, 38, 70)')
  assert.equal(withList.listText, '#ffffff')
  assert.equal(withList.listTextMuted, '#d5deea')
  assert.equal(withList.chromeSurface, '#13223b')

  // A theme that names no list colours says nothing about the list.
  const withoutList = reduceNativeShellPresentation(withList, { type: 'theme', surface: '#111827' })
  assert.equal(withoutList.listSurface, 'rgb(35, 38, 70)')
  assert.equal(withoutList.chromeSurface, '#111827')
})

test('Ticket is offered only once the person has a project', () => {
  assert.equal(DEFAULT_NATIVE_SHELL_PRESENTATION.creationOffers.ticket, false)
  const offered = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'nessie:creation-options',
    ticket: true,
  })
  assert.equal(offered.creationOffers.ticket, true)
  // Anything but a literal true — sign-out's false, a malformed value — hides it.
  assert.equal(
    reduceNativeShellPresentation(offered, { type: 'nessie:creation-options', ticket: false }).creationOffers.ticket,
    false,
  )
  assert.equal(
    reduceNativeShellPresentation(offered, { type: 'nessie:creation-options' }).creationOffers.ticket,
    false,
  )
})

test('atomic theme applies background and focus mode and avoids redundant updates', () => {
  const first = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'theme',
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
    background: '#562d57',
    focusModeEnabled: true,
    headerSurface: '#3d123e',
    headerText: '#fbf0fd',
    listSurface: '#562d57',
    chatColors: { surface: '#ffffff', text: '#1d1d1d' },
  })
  assert.equal(duplicateTheme, first)
})

test('the colours kept for the next cold start draw the same frame and name nobody', () => {
  const drawn = reduceNativeShellPresentation({
    ...DEFAULT_NATIVE_SHELL_PRESENTATION,
    teamName: 'UnlikeOtherAI',
    teamAvatarUrl: 'https://example.com/team.png',
    nativeAccount: { ...DEFAULT_NATIVE_SHELL_PRESENTATION.nativeAccount, name: 'Ada', userId: 'ada' },
  }, {
    type: 'theme',
    background: '#562d57',
    focusModeEnabled: true,
    headerSurface: '#3d123e',
    headerText: '#fbf0fd',
    listSurface: '#562d57',
    listText: '#fbf0fd',
    listTextMuted: '#e7d6ee',
    scheme: 'light',
    chatColors: { surface: '#ffffff', text: '#1d1d1d' },
  })
  const snapshot = startupThemeSnapshot(drawn)
  assert.doesNotMatch(JSON.stringify(snapshot), /UnlikeOtherAI|example\.com|Ada|ada/)

  const next = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, snapshot)
  assert.deepEqual(next, {
    ...drawn,
    teamName: null,
    teamAvatarUrl: null,
    nativeAccount: { ...DEFAULT_NATIVE_SHELL_PRESENTATION.nativeAccount, focusModeEnabled: true },
  })
})
