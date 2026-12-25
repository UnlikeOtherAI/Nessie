import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { conversationRowProps } from '../src/conversation/conversationRow'
import { monthGrid } from '../src/inputs/calendar'
import { avatarInitials, avatarTone } from '../src/marks/avatar'
import { applyPalette, parseColor, schemeForSurface, withAlpha } from '../src/theme/color'
import { defaultStrings, formatPage } from '../src/theme/strings'
import { scaleType } from '../src/theme/text-scale'
import type { Palette } from '../src/theme/tokens.generated'

const require = createRequire(import.meta.url)
const read = (file: string): unknown => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'))

test('reads CSS colours', () => {
  assert.deepEqual(parseColor('#1f6feb'), { r: 31, g: 111, b: 235, a: 1 })
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 })
  assert.equal(parseColor('#00000080')?.a, 128 / 255)
  assert.deepEqual(parseColor('rgba(11, 23, 42, 0.45)'), { r: 11, g: 23, b: 42, a: 0.45 })
  assert.equal(parseColor('tomato'), null)
  assert.equal(parseColor('#12'), null)
  assert.equal(withAlpha('#1f6feb', 0.2), 'rgba(31, 111, 235, 0.2)')
  assert.equal(withAlpha('tomato', 0.2), 'tomato')
})

test('the surface decides the scheme', () => {
  assert.equal(schemeForSurface('#ffffff'), 'light')
  assert.equal(schemeForSurface('#0b1120'), 'dark')
  assert.equal(schemeForSurface('#232646'), 'dark')
  assert.equal(schemeForSurface('nonsense'), null)
})

test('host colours replace roles and switch the scheme', () => {
  const base = { scheme: 'light', surface: '#ffffff', accent: '#1f6feb', ink: '#0b1120' } as Palette
  const palette = applyPalette(base, { surface: '#0b1120', accent: '#ff0000', ink: 'nonsense' })
  assert.equal(palette.scheme, 'dark')
  assert.equal(palette.accent, '#ff0000')
  assert.equal(palette.ink, '#0b1120')
  assert.equal(base.surface, '#ffffff')
})

test('letters and lines grow together at the text size of the person', () => {
  const type = { body: { fontSize: 16, lineHeight: 22, fontWeight: '400' }, mono: {
    fontSize: 13, lineHeight: 18, fontWeight: '400', fontFamily: 'Menlo',
  } } as const
  assert.equal(scaleType(type, 1), type)
  assert.deepEqual(scaleType(type, 1.125).body, { fontSize: 18, lineHeight: 24.75, fontWeight: '400' })
  assert.deepEqual(scaleType(type, 0.875).body.fontSize, 14)
  assert.equal(scaleType(type, 0.875).mono.fontFamily, 'Menlo')
})

test('the page string takes both numbers', () => {
  assert.equal(formatPage(defaultStrings, 2, 7), 'Page 2 of 7')
  assert.equal(formatPage({ ...defaultStrings, pageOf: 'Strana %1$d z %2$d' }, 3, 9), 'Strana 3 z 9')
})

test('one selected conversation button keeps the source, progress and full localized unread count', () => {
  let opened = 0
  const row = conversationRowProps({
    title: 'Faktury',
    preview: 'Kontroluji platby',
    time: '09:44',
    unreadCount: 124,
    sourceIcon: 'calendarClock',
    sourceLabel: 'Plán',
    isSelected: true,
    runningLabel: 'Probíhá',
    unreadLabel: '124 nepřečtených',
    onPress: () => { opened += 1 },
  })
  assert.deepEqual(row.leading, { kind: 'icon', name: 'calendarClock' })
  assert.deepEqual(row.accessory, { kind: 'badge', count: 124 })
  assert.equal(row.isEmphasized, true)
  assert.equal(row.isSelected, true)
  assert.equal(row.subtitle, 'Probíhá · Kontroluji platby')
  assert.equal(row.meta, '09:44')
  assert.equal(row.accessibilityLabel, 'Faktury, Plán, Probíhá, Kontroluji platby, 09:44, 124 nepřečtených')
  assert.equal(opened, 0)
  row.onPress()
  assert.equal(opened, 1)
})

test('a project and its failure stay visible without a preview or formatted unread phrase', () => {
  const row = conversationRowProps({
    title: 'Brightwater',
    unreadCount: 103,
    sourceIcon: 'checklist',
    sourceLabel: 'Projekt',
    failedLabel: 'Selhalo',
    onPress: () => {},
  })
  assert.deepEqual(row.leading, { kind: 'icon', name: 'checklist' })
  assert.equal(row.subtitle, 'Selhalo')
  assert.equal(row.accessibilityLabel, 'Brightwater, Projekt, Selhalo, 103')
})

test('a read chat omits incomplete source metadata, emphasis and any stale unread phrase', () => {
  const chat = { title: 'Objednávka', onPress: () => {}, unreadLabel: '3 nepřečtené' }
  const row = conversationRowProps(chat)
  assert.equal(row.leading, undefined)
  assert.equal(row.subtitle, undefined)
  assert.equal(row.accessory, undefined)
  assert.equal(row.isEmphasized, false)
  assert.equal(row.isSelected, false)
  assert.equal(row.accessibilityLabel, 'Objednávka')
  const unlabelled = conversationRowProps({
    ...chat, preview: 'Hotovo', unreadCount: -1, sourceIcon: 'mail', sourceLabel: ' ',
  })
  assert.equal(conversationRowProps({ ...chat, time: '  ' }).meta, undefined)
  assert.equal(unlabelled.leading, undefined)
  assert.equal(unlabelled.accessory, undefined)
  assert.equal(unlabelled.isEmphasized, false)
  assert.equal(unlabelled.subtitle, 'Hotovo')
  assert.equal(unlabelled.accessibilityLabel, 'Objednávka, Hotovo')
  assert.equal(conversationRowProps({ ...chat, sourceLabel: 'E-mail' }).accessibilityLabel, 'Objednávka')
})

test('a month is laid out in whole weeks', () => {
  // December 2026 starts on a Tuesday.
  const monday = monthGrid(2026, 11, 1)
  assert.equal(monday.length, 5)
  assert.deepEqual(monday[0], [null, 1, 2, 3, 4, 5, 6])
  assert.deepEqual(monday[4], [28, 29, 30, 31, null, null, null])
  assert.deepEqual(monthGrid(2026, 11, 0)[0], [null, null, 1, 2, 3, 4, 5])
  // February 2026 starts on a Sunday and has exactly four weeks.
  assert.equal(monthGrid(2026, 1, 0).length, 4)
  assert.equal(monthGrid(2026, 1, 1).length, 5)
})

test('avatars fall back to initials and a colour chosen from the name', () => {
  assert.equal(avatarInitials('Ana Novak'), 'AN')
  assert.equal(avatarInitials('billing'), 'B')
  assert.equal(avatarInitials('Čeněk Řezáč'), 'ČŘ')
  assert.equal(avatarInitials('Ana-Maria de la Cruz'), 'AM')
  assert.equal(avatarInitials('  '), '')
  // The SwiftUI avatar sums the same Unicode scalars, so these hold on both platforms.
  assert.equal(avatarTone('Ana Novak'), 'accent')
  assert.equal(avatarTone('Ben Okoro'), 'info')
  assert.equal(avatarTone('Čeněk Řezáč'), 'success')
  assert.equal(avatarTone('Billing agent'), 'danger')
})

test('every icon names a Material glyph that exists', () => {
  const icons = read('tokens/icons.json') as Record<string, { sf: string; material: string }>
  const glyphs = require(
    '@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialIcons.json',
  ) as Record<string, number>
  const missing = Object.entries(icons)
    .filter(([, icon]) => glyphs[icon.material] === undefined)
    .map(([name, icon]) => `${name} → ${icon.material}`)
  assert.deepEqual(missing, [])
  assert.ok(Object.keys(icons).length > 100)
})

test('both themes give every scope every colour role', () => {
  const tokens = read('tokens/tokens.json') as {
    roles: string[]
    themes: Record<string, Record<string, Record<string, string>>>
  }
  assert.deepEqual(Object.keys(tokens.themes), ['light', 'dark'])
  for (const [themeName, theme] of Object.entries(tokens.themes)) {
    for (const scope of ['content', 'navigation', 'bar']) {
      for (const role of tokens.roles) {
        const value = theme[scope]?.[role]
        assert.ok(value && parseColor(value), `${themeName}.${scope}.${role} is not a colour: ${String(value)}`)
      }
    }
  }
})
