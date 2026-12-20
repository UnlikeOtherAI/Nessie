import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  isIosPhoneShell,
  isIpadShell,
  isTransparentColour,
  NATIVE_CHROME_PALETTE_SELECTOR,
  NATIVE_CONTENT_PALETTE_SELECTOR,
  NATIVE_LIST_SURFACE_EVENT,
  NATIVE_LIST_SURFACE_SELECTOR,
  readNativeBackdrop,
  readNativeChatColors,
  readNativeChromeTheme,
  readNativeListPalette,
} from '../src/lib/native-chrome-theme.js'

const palette = (tokens: Record<string, string>, colorScheme = 'dark') => ({
  colorScheme,
  getPropertyValue: (name: string) => ` ${tokens[name] ?? ''} `,
})

const NESSIE_CHROME = palette({
  '--accent': '#2f80ed',
  '--accent-strong': '#8cc5ff',
  '--main': '#13223b',
  '--on-accent': '#ffffff',
  '--panel': '#13223b',
  '--rail': '#0b172a',
  '--tx': '#ffffff',
  '--tx2': '#d5deea',
  '--tx3': '#9fb0c8',
})

test('native chat uses work-surface links and controls alongside navigation selection', () => {
  const work = palette({ '--accent-soft': '#f9e6ef', '--main': '#fffafa', '--tx': '#351932', '--tx2': '#725470', '--line': '#eadce7',
    '--overlay-weak': 'rgba(60,30,40,.08)', '--overlay-strong': 'rgba(60,30,40,.16)', '--scrim': '#422c42',
    '--lnk': '#85445f', '--danger-text': '#971a37', '--warning-text': '#894b20' })
  const navigation = palette({ '--main': '#241a22', '--accent-soft': '#524052' })
  assert.deepEqual(readNativeChatColors(work, navigation), {
    surface: '#fffafa', text: '#351932', textMuted: '#725470', divider: '#eadce7',
    controlSurface: 'rgba(60,30,40,.08)', controlPressed: 'rgba(60,30,40,.16)', scrim: '#422c42',
    link: '#85445f', danger: '#971a37', warning: '#894b20', contentSelection: '#f9e6ef', selection: '#524052',
    contentAccent: '', contentOnAccent: '',
    navDanger: '', navWarning: '', navDivider: '', navControlSurface: '', navControlPressed: '',
    success: '', warningFill: '', dangerFill: '', navSuccess: '', navWarningFill: '', navDangerFill: '',
    navDangerSoft: '', navMuted: '',
  })
})

test('native lists read presence and unread fills from the navigation scope, conversations from the work surface', () => {
  const work = palette({ '--success': '#15803d', '--warning': '#d97706', '--danger': '#dc2626' })
  const navigation = palette({
    '--success': '#4ade80', '--warning': '#fbbf24', '--danger': '#f87171', '--danger-soft': 'rgba(248,113,113,.16)',
    '--muted': '#9fb0c8',
  })
  const colors = readNativeChatColors(work, navigation)
  assert.deepEqual({
    success: colors.success, warningFill: colors.warningFill, dangerFill: colors.dangerFill,
    navSuccess: colors.navSuccess, navWarningFill: colors.navWarningFill, navDangerFill: colors.navDangerFill,
    navDangerSoft: colors.navDangerSoft, navMuted: colors.navMuted,
  }, {
    success: '#15803d', warningFill: '#d97706', dangerFill: '#dc2626', navSuccess: '#4ade80',
    navWarningFill: '#fbbf24', navDangerFill: '#f87171', navDangerSoft: 'rgba(248,113,113,.16)', navMuted: '#9fb0c8',
  })
})

test('the theme message carries the chrome palette, not the work surface', () => {
  assert.deepEqual(readNativeChromeTheme(NESSIE_CHROME), {
    accent: '#2f80ed',
    accentStrong: '#8cc5ff',
    chromeSource: 'page',
    headerSurface: '#0b172a',
    headerText: '#ffffff',
    inactive: '#9fb0c8',
    onAccent: '#ffffff',
    scheme: 'dark',
    surface: '#13223b',
    text: '#ffffff',
    textMuted: '#d5deea',
    type: 'theme',
  })
})

const backdrop = (over: Partial<Parameters<typeof readNativeBackdrop>[0]> = {}) =>
  readNativeBackdrop({ focusSurface: null, ipad: false, iosPhone: false, palette: NESSIE_CHROME, ...over })

test('the backdrop is the chrome rail, its --main on an iPhone, and the work surface in focus', () => {
  assert.equal(backdrop(), '#0b172a')
  assert.equal(backdrop({ iosPhone: true }), '#13223b')
  assert.equal(backdrop({ focusSurface: 'rgb(255, 255, 255)', iosPhone: true }), 'rgb(255, 255, 255)')
})

// The iPad's backdrop *is* its top bar: the shell insets the page and draws the
// toolbar in the band above it, so focus mode's white work surface put dark
// pills on a white band with a charcoal sidebar beside them.
test('an iPad keeps the chrome rail behind its toolbar, focus mode included', () => {
  assert.equal(backdrop({ ipad: true }), '#0b172a')
  assert.equal(backdrop({ focusSurface: 'rgb(255, 255, 255)', ipad: true }), '#0b172a')
})

test('only an iOS phone shell reads the iPhone backdrop', () => {
  assert.equal(isIosPhoneShell({ formFactor: 'phone', platform: 'ios' }), true)
  assert.equal(isIosPhoneShell({ formFactor: 'large-phone-landscape', platform: 'ios' }), true)
  assert.equal(isIosPhoneShell({ formFactor: 'ipad', platform: 'ios' }), false)
  assert.equal(isIosPhoneShell({ formFactor: 'phone', platform: 'android' }), false)
  assert.equal(isIosPhoneShell(null), false)
})

test('only an iPad shell keeps the rail through focus mode', () => {
  assert.equal(isIpadShell({ formFactor: 'ipad', platform: 'ios' }), true)
  assert.equal(isIpadShell({ formFactor: 'phone', platform: 'ios' }), false)
  assert.equal(isIpadShell({ formFactor: 'ipad', platform: 'android' }), false)
  assert.equal(isIpadShell(null), false)
})

test('a transparent shell background never becomes the backdrop', () => {
  assert.equal(isTransparentColour('rgba(0, 0, 0, 0)'), true)
  assert.equal(isTransparentColour('transparent'), true)
  assert.equal(isTransparentColour(''), true)
  assert.equal(isTransparentColour('rgb(255, 255, 255)'), false)
})

// The palette element is only as good as the rules that reach it: a chrome
// scope that forgets it would publish the work surface to the native header,
// which is exactly how the white iPhone header under Nessie happened.
const styles = readFileSync(fileURLToPath(new URL('../src/styles.css', import.meta.url)), 'utf8')

const ruleSelectorsContaining = (declaration: string): string[] => {
  const rules: string[] = []
  const pattern = /([^{}]+)\{([^}]*)\}/g
  for (const match of styles.matchAll(pattern)) {
    if (match[2]?.includes(declaration)) rules.push(match[1]!.trim())
  }
  return rules
}

test('every rule that re-scopes chrome tokens also reaches the native palette element', () => {
  const nessieChrome = ruleSelectorsContaining('--rail: var(--navigation-rail);')
    .find((selectors) => selectors.includes('.admin-frame > .admin-topbar'))
  assert.ok(nessieChrome, 'the shared navigation chrome rule was not found')
  assert.match(nessieChrome, /\[data-theme="nessie"\]/)
  assert.match(nessieChrome, /\[data-theme="nebula"\]/)
  assert.match(nessieChrome, /\[data-theme\^="custom:"\]/)
  assert.match(nessieChrome, /\.admin-frame > \.native-chrome-palette/)
  assert.match(nessieChrome, /\.phone-contextual-root/)
  assert.match(styles, /\.phone-contextual-root > header \{\s+background: var\(--rail\);/)
  assert.match(nessieChrome, /\.focus-mode, \.focus-mode \*, \.overlays-focus-mode, \.overlays-focus-mode \*/)
  assert.match(styles, /--navigation-rail: #0b172a;/)

  const focusChrome = ruleSelectorsContaining('--rail: #242424;')
    .find((selectors) => selectors.includes('.focus-mode > .admin-topbar'))
  assert.ok(focusChrome, 'the focus-mode chrome rule was not found')
  assert.match(focusChrome, /\.focus-mode > \.native-chrome-palette/)

  const focusWorkSurface = ruleSelectorsContaining('--main: #ffffff;')
    .find((selectors) => selectors.includes('.focus-mode > .admin-shell'))
  assert.ok(focusWorkSurface, 'the focus-mode work-surface rule was not found')
  assert.match(focusWorkSurface, /\.focus-mode > \.native-content-palette/)

  const transitionBlock = ruleSelectorsContaining('--rail 300ms var(--easing-standard)')
    .find((selectors) => selectors.includes('.admin-frame > .admin-shell'))
  assert.ok(transitionBlock, 'the palette transition block was not found')
  assert.doesNotMatch(transitionBlock, /native-chrome-palette/)
  assert.doesNotMatch(transitionBlock, /native-content-palette/)

  // Focus is excluded from the navigation palette and declared after it.
  assert.ok(styles.indexOf(nessieChrome) < styles.indexOf(focusChrome))
})

test('the bridge reads the elements exactly where styles.css addresses them', () => {
  assert.equal(NATIVE_CHROME_PALETTE_SELECTOR, '.admin-frame > .native-chrome-palette')
  assert.equal(NATIVE_CONTENT_PALETTE_SELECTOR, '.admin-frame > .native-content-palette')
})

test('the creation sheet takes the colours of the list itself, not the chrome probe', () => {
  // A phone in focus mode: the chrome probe says charcoal, but the channels
  // list under the creation control is the paper work surface.
  const paperList = {
    ...palette({ '--tx': '#1d1d1d', '--tx2': '#4a4a4a' }, 'light'),
    backgroundColor: 'rgb(255, 255, 255)',
  }
  assert.deepEqual(readNativeListPalette(paperList), {
    listSurface: 'rgb(255, 255, 255)',
    listText: '#1d1d1d',
    listTextMuted: '#4a4a4a',
  })
  // A list with no background of its own names no colour to match.
  assert.equal(readNativeListPalette({ ...paperList, backgroundColor: 'rgba(0, 0, 0, 0)' }), null)
})

test('the list the sheet floats over is the channels list, and it asks for a fresh read', () => {
  const sidebar = readFileSync(
    fileURLToPath(new URL('../src/layouts/admin-shell/SidebarNav.tsx', import.meta.url)),
    'utf8',
  )
  const menu = readFileSync(
    fileURLToPath(new URL('../src/components/shared/sidebar-menu/SidebarMenu.tsx', import.meta.url)),
    'utf8',
  )
  const bridge = readFileSync(
    fileURLToPath(new URL('../src/bridges/NativeChromeThemeBridge.tsx', import.meta.url)),
    'utf8',
  )
  assert.equal(NATIVE_LIST_SURFACE_SELECTOR, '.admin-sidebar-nav')
  // The one sidebar menu names the Channels list, and only it.
  assert.match(menu, /model\.id === 'channels' \? 'admin-sidebar-nav' : ''/)
  assert.match(sidebar, /window\.dispatchEvent\(new Event\(NATIVE_LIST_SURFACE_EVENT\)\)/)
  assert.match(bridge, /window\.addEventListener\(NATIVE_LIST_SURFACE_EVENT, schedule\)/)
  assert.match(bridge, /window\.removeEventListener\(NATIVE_LIST_SURFACE_EVENT, schedule\)/)
  assert.equal(NATIVE_LIST_SURFACE_EVENT, 'nessie:native-list-surface')
})
