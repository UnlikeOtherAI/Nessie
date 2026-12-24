import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { contrastRatio, rgbToHex } from '@nessie/schemas/colour'
import { mixColor } from './chrome-transition'
import { parseRgb } from './webview-inject'

import {
  NATIVE_CREATION_ACTION_SIZE,
  NATIVE_CREATION_GLYPH_SIZE,
  NATIVE_CREATION_OPTIONS,
  NATIVE_CREATION_OPTION_COLORS,
  nativeCreationMenuMetrics,
  nativeCreationOptionColors,
  nativeCreationSheetPalette,
  shouldDismissNativeCreationMenu,
  visibleNativeCreationOptions,
} from './native-creation-menu'

test('Apple creation rows retain the web create menu hue pairs', () => {
  // Mirrored from `.create-menu-icon-<kind>` in admin/src/styles.css: the badge
  // is the hue washed over the sheet at the web's own percentage, the glyph a
  // darker shade of that hue. Message stays on the theme accent and is never
  // a row, so it has no pair here.
  assert.deepEqual(NATIVE_CREATION_OPTION_COLORS, {
    project: { glyph: '#a96400', wash: '#d98600', washOpacity: 0.19 },
    channel: { glyph: '#258143', wash: '#3ba55c', washOpacity: 0.19 },
    website: { glyph: '#0b7391', wash: '#0e8fb3', washOpacity: 0.18 },
    agent: { glyph: '#5b3ed6', wash: '#7a5af8', washOpacity: 0.18 },
    ticket: { glyph: '#b8285c', wash: '#e0457b', washOpacity: 0.18 },
  })
})

test('Android creation marks use the visible sheet ink across themes', () => {
  for (const [text, surface] of [['#172346', '#ffffff'], ['#f0e6fa', '#111827'], ['#31221d', '#fff9ed']]) {
    for (const option of NATIVE_CREATION_OPTIONS) {
      assert.deepEqual(nativeCreationOptionColors(option.action, { monochrome: true, surface, text }),
        { glyph: text, wash: text, washOpacity: 0.12 })
    }
  }
})

test('Apple creation glyphs stay readable on daylight and midnight badges', () => {
  for (const [text, surface] of [['#111827', '#ffffff'], ['#e5e7eb', '#111827']]) {
    for (const option of NATIVE_CREATION_OPTIONS) {
      const colors = nativeCreationOptionColors(option.action, { monochrome: false, surface, text })
      const [r, g, b] = parseRgb(mixColor(surface, colors.wash, colors.washOpacity))!
      const fill = rgbToHex({ r: r / 255, g: g / 255, b: b / 255 })
      assert.ok(contrastRatio(fill, colors.glyph) >= 4.5, `${option.action} on ${surface}`)
    }
  }
  assert.equal(nativeCreationOptionColors('agent', { monochrome: false, surface: '#111827', text: '#e5e7eb' }).glyph,
    '#e5e7eb')
})

test('Ticket follows Message: the row directly above the Message button', () => {
  assert.deepEqual(
    NATIVE_CREATION_OPTIONS.map((option) => option.action),
    ['project', 'channel', 'website', 'agent', 'ticket'],
  )
  // Message is the morphing compose button, never a row in the list.
  assert.equal(
    NATIVE_CREATION_OPTIONS.some((option) => (option.action as string) === 'message'),
    false,
  )
  assert.deepEqual(NATIVE_CREATION_OPTIONS.at(-1), { action: 'ticket', icon: 'ticket' })
})

test('the native menu omits project creation when the admin hides it', () => {
  const shown = visibleNativeCreationOptions({ project: false, ticket: true, website: true })
  assert.deepEqual(shown.map(({ action }) => action),
    ['channel', 'website', 'agent', 'ticket'])
})

test('Ticket and Website are rows only for somebody the admin says can make one', () => {
  assert.deepEqual(
    visibleNativeCreationOptions({ project: true, ticket: false, website: false }).map((option) => option.action),
    ['project', 'channel', 'agent'],
  )
  const everything = visibleNativeCreationOptions({ project: true, ticket: true, website: true })
  assert.deepEqual(everything, NATIVE_CREATION_OPTIONS)
})

test('every badge draws the web menu glyph, a Font Awesome 6 solid icon, at one size', () => {
  // The web's `CreateMenuTrigger` draws faFolderPlus, faHashtag, faPenNib,
  // faRobot and faTicket at 16px in a 38px badge. A name missing from the free solid set
  // would render nothing, so each one is checked against the shipped metadata.
  const require = createRequire(import.meta.url)
  const metadata = JSON.parse(readFileSync(require.resolve(
    '@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/FontAwesome6Free_meta.json',
  ), 'utf8')) as { solid: string[] }
  assert.deepEqual(
    Object.fromEntries(NATIVE_CREATION_OPTIONS.map((option) => [option.action, option.icon])),
    { agent: 'robot', channel: 'hashtag', project: 'folder-plus', ticket: 'ticket', website: 'pen-nib' },
  )
  for (const option of NATIVE_CREATION_OPTIONS) {
    assert.ok(metadata.solid.includes(option.icon), `${option.icon} is a free solid glyph`)
  }
  assert.equal(NATIVE_CREATION_GLYPH_SIZE, 16)
})

test('the sheet takes the colours of the list beneath it', () => {
  const chrome = {
    chromeSurface: '#13223b',
    phoneText: '#ffffff',
    phoneTextMuted: '#d5deea',
  }
  // A phone in focus mode: charcoal chrome, a paper list — the sheet is paper.
  assert.deepEqual(nativeCreationSheetPalette({
    ...chrome,
    listSurface: 'rgb(255, 255, 255)',
    listText: '#1d1d1d',
    listTextMuted: '#4a4a4a',
  }), { mutedText: '#4a4a4a', surface: 'rgb(255, 255, 255)', text: '#1d1d1d' })
  // An admin that predates the list palette: the chrome palette it does send.
  assert.deepEqual(nativeCreationSheetPalette({
    ...chrome,
    listSurface: null,
    listText: null,
    listTextMuted: null,
  }), { mutedText: '#d5deea', surface: '#13223b', text: '#ffffff' })
})

test('a creation sheet stays open until an external menu dismissal arrives', () => {
  assert.equal(shouldDismissNativeCreationMenu({
    creationOpen: true,
    dismissVersion: 0,
    previousDismissVersion: 0,
  }), false)
  assert.equal(shouldDismissNativeCreationMenu({
    creationOpen: true,
    dismissVersion: 1,
    previousDismissVersion: 0,
  }), true)
  assert.equal(shouldDismissNativeCreationMenu({
    creationOpen: false,
    dismissVersion: 1,
    previousDismissVersion: 0,
  }), false)
})

test('the creation control lays out inside whichever lane it is given', () => {
  // A phone's lane is the whole screen: the compose circle stands 18pt above
  // the tab bar, and the Message row it becomes spans the sheet's inner width.
  assert.deepEqual(nativeCreationMenuMetrics({ bottom: 83, left: 16, right: 16 }, 393), {
    collapsedBottom: 101,
    collapsedRight: 22,
    expandedBottom: 99,
    expandedRight: 24,
    messageActionWidth: 345,
    sheetBottom: 91,
  })
  // An iPad's lane is its pinned list column, so the same control lands
  // against the column's own trailing edge rather than the window's.
  assert.deepEqual(nativeCreationMenuMetrics({ bottom: 24, left: 16, right: 764 }, 1024), {
    collapsedBottom: 42,
    collapsedRight: 770,
    expandedBottom: 40,
    expandedRight: 772,
    messageActionWidth: 228,
    sheetBottom: 32,
  })
  // A lane narrower than the compose circle keeps the circle's size rather
  // than collapsing the Message row to nothing.
  assert.equal(
    nativeCreationMenuMetrics({ bottom: 0, left: 16, right: 940 }, 1024).messageActionWidth,
    NATIVE_CREATION_ACTION_SIZE,
  )
})
