import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { SCREEN_BAR_ICONS } from '@nessie/screen-bar'

const require = createRequire(import.meta.url)
const glyphMap = require('@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialIcons.json')

test('every shared screen-bar icon names a shipped native Material glyph', () => {
  for (const [name, glyph] of Object.entries(SCREEN_BAR_ICONS)) {
    assert.equal(typeof glyphMap[glyph], 'number', `${name}: ${glyph}`)
  }
})
