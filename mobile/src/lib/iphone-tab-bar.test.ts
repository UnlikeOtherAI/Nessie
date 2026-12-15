import assert from 'node:assert/strict'
import test from 'node:test'
import { isDark } from './native-colour'
import { resolveIphoneTabBarTintColors, type IphoneTabBarTintInput } from './iphone-tab-bar'

const nebulaBase = (dockOverList: boolean): IphoneTabBarTintInput => ({
  dockOverList,
  background: '#562d57',
  chromeSurface: '#3d123e',
  accent: '#853a8c',
  strongAccent: '#4c174d',
  inactive: '#d7bfd9',
  listSurface: '#562d57',
  listText: '#fbf0fd',
  listTextMuted: '#d7bfd9',
  phoneHeaderText: '#fbf0fd',
  phoneText: '#1d1c1d',
  phoneTextMuted: '#616061',
  chatColors: {
    surface: '#fdfdfd',
    text: '#1d1c1d',
    textMuted: '#616061',
    contentAccent: '#853a8c',
  },
})

test('Nebula keeps light foregrounds over dark navigation lists', () => {
  const tints = resolveIphoneTabBarTintColors(nebulaBase(true))
  assert.equal(tints.activeTintColor, '#fbf0fd')
  assert.equal(tints.inactiveTintColor, '#d7bfd9')
  assert.equal(isDark(tints.activeTintColor), false)
})

test('Nebula uses dark high-contrast accent and muted ink over white conversation pages', () => {
  const tints = resolveIphoneTabBarTintColors(nebulaBase(false))
  assert.equal(tints.activeTintColor, '#853a8c')
  assert.equal(tints.inactiveTintColor, '#616061')
  assert.equal(isDark(tints.activeTintColor), true)
  assert.equal(isDark(tints.inactiveTintColor), true)

  const withoutContentAccent = resolveIphoneTabBarTintColors({
    ...nebulaBase(false),
    background: '#fdfdfd',
    chatColors: null,
  })
  assert.equal(withoutContentAccent.activeTintColor, '#4c174d')
  assert.equal(withoutContentAccent.inactiveTintColor, '#616061')
})

test('Dark surface preserves light active and inactive tab bar tints', () => {
  const tints = resolveIphoneTabBarTintColors({
    dockOverList: false,
    background: '#1a1d21',
    chromeSurface: '#121519',
    accent: '#8cc5ff',
    strongAccent: '#2563eb',
    inactive: '#9ca3af',
    phoneText: '#f3f4f6',
    phoneTextMuted: '#9ca3af',
    chatColors: {
      surface: '#1a1d21',
      text: '#f3f4f6',
      textMuted: '#9ca3af',
      contentAccent: '#8cc5ff',
    },
  })
  assert.equal(tints.activeTintColor, '#8cc5ff')
  assert.equal(tints.inactiveTintColor, '#9ca3af')
})

test('Focus mode never leaves low-contrast muted ink on light list or page surfaces', () => {
  const focusList = resolveIphoneTabBarTintColors({
    dockOverList: true,
    background: '#ffffff',
    chromeSurface: '#ffffff',
    accent: '#b9b9bc',
    strongAccent: '#ececee',
    inactive: '#b9b9bc',
    listSurface: '#ffffff',
    listText: '#1d1c1d',
    listTextMuted: '#b9b9bc',
    phoneHeaderText: '#1d1c1d',
    phoneText: '#1d1c1d',
    phoneTextMuted: '#616061',
  })
  assert.equal(isDark(focusList.activeTintColor), true)
  assert.equal(isDark(focusList.inactiveTintColor), true)

  const focusPage = resolveIphoneTabBarTintColors({
    dockOverList: false,
    background: '#ffffff',
    chromeSurface: '#ffffff',
    accent: '#b9b9bc',
    strongAccent: '#ececee',
    inactive: '#b9b9bc',
    listSurface: '#ffffff',
    listText: '#1d1c1d',
    listTextMuted: '#616061',
    phoneHeaderText: '#1d1c1d',
    phoneText: '#1d1c1d',
    phoneTextMuted: '#616061',
    chatColors: {
      surface: '#ffffff',
      text: '#1d1c1d',
      textMuted: '#616061',
      contentAccent: '#ececee',
    },
  })
  assert.equal(isDark(focusPage.activeTintColor), true)
  assert.equal(focusPage.inactiveTintColor, '#616061')
})
