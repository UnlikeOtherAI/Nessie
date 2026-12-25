import assert from 'node:assert/strict'
import test from 'node:test'

import { NATIVE_FOCUS_CHROME, applyNativeFocusChrome } from './native-focus-chrome'
import {
  DEFAULT_NATIVE_SHELL_PRESENTATION,
  reduceNativeShellPresentation,
  type NativeShellPresentation,
} from './native-shell-presentation'
import type { ThemeMessage } from '../lib/native-shell-message'

const themed = (over: Partial<ThemeMessage> = {}): NativeShellPresentation =>
  reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, {
    type: 'theme',
    accent: '#b45309',
    accentStrong: '#7c2d12',
    headerSurface: '#f1e9dc',
    headerText: '#2b2018',
    inactive: '#806b58',
    scheme: 'light',
    surface: '#fffdf8',
    text: '#2b2018',
    textMuted: '#74665b',
    ...over,
  })

const withFocus = (
  presentation: NativeShellPresentation,
  focusModeEnabled: boolean,
): NativeShellPresentation => ({
  ...presentation,
  nativeAccount: { ...presentation.nativeAccount, focusModeEnabled },
})

test('until a theme arrives, focus mode draws the monochrome navigation palette', () => {
  const focused = applyNativeFocusChrome(withFocus(DEFAULT_NATIVE_SHELL_PRESENTATION, true))

  assert.equal(focused.phoneHeaderSurface, '#242424')
  assert.equal(focused.phoneHeaderText, '#f1f1f1')
  assert.equal(focused.chromeSurface, '#353535')
  assert.equal(focused.accent, '#b9b9bc')
  assert.equal(focused.strongAccent, '#ececee')
  assert.equal(focused.inactive, '#aeaeaf')
})

test('without focus mode the colours stay as they are', () => {
  for (const presentation of [DEFAULT_NATIVE_SHELL_PRESENTATION, withFocus(themed(), false)]) {
    assert.equal(applyNativeFocusChrome(presentation), presentation)
  }
})

// The frame matches the work surface, and the status bar takes its contrast from it.
test('focus mode leaves the background of the theme alone', () => {
  const paper = withFocus(themed({ background: '#ffffff' }), true)

  assert.equal(applyNativeFocusChrome(paper).background, '#ffffff')
})

test('the focus colours of a theme are drawn as they are over a dark backdrop', () => {
  const focused = withFocus(themed({
    accent: '#c0c0c4', headerSurface: '#1f1f1f', headerText: '#fafafa', surface: '#2c2c2c',
  }), true)

  assert.deepEqual(applyNativeFocusChrome(focused), focused)
})

test('light focus backdrops get dark controls with a white action glyph', () => {
  const plain = { ...DEFAULT_NATIVE_SHELL_PRESENTATION, background: '#ffffff' }
  for (const presentation of [plain, themed({ background: '#ffffff' })]) {
    const focused = applyNativeFocusChrome(withFocus(presentation, true))

    assert.equal(focused.accent, '#242424')
    assert.equal(focused.strongAccent, '#353535')
    assert.equal(focused.phoneOnAccent, '#ffffff')
    assert.equal(focused.phoneHeaderSurface, presentation.themed ? '#f1e9dc' : '#242424')
  }
})

test('the focus chrome palette never carries a background of its own', () => {
  assert.equal('background' in NATIVE_FOCUS_CHROME, false)
})
