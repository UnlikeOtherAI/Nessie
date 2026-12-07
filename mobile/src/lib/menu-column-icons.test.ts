import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const require = createRequire(import.meta.url)
const materialGlyphs = require('@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialIcons.json') as Record<string, number>

const testDir = dirname(fileURLToPath(import.meta.url))

const read = (relativePath: string): string =>
  readFileSync(resolve(testDir, relativePath), 'utf8')

const extractObjectKeys = (block: string): string[] => {
  const keys: string[] = []
  for (const match of block.matchAll(/['"]?([a-zA-Z0-9_-]+)['"]?\s*:\s*['"][^'"]+['"]/g)) {
    keys.push(match[1])
  }
  return keys
}

const EXTRA_MARKS = [
  'flag', 'user', 'handshake', 'heart', 'circle-check', 'bolt', 'seedling', 'trophy',
  'briefcase', 'box-archive', 'tag', 'face-smile', 'face-meh', 'face-grin-wink',
  'face-grin-beam', 'face-frown', 'face-sad-tear', 'face-meh-blank',
  'facebook-messenger', 'facebook', 'instagram', 'whatsapp', 'icloud',
] as const

test('every admin icon and custom menu mark is mapped in both iOS and Android native menus', () => {
  const registrySource = read('../../../admin/src/components/primitives/icons/registry.ts')
  const iconsBlock = registrySource.split('export const ICONS = {')[1].split('} satisfies')[0]
  const registryIcons = [...iconsBlock.matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)]
    .map(match => match[1])
    .filter(name => name !== 'shortcutArrow' && name !== 'd')

  const swiftSource = read('../../modules/nessie-chat/ios/MenuColumnView.swift')
  const swiftBlock = swiftSource.split('private let menuSymbols = [')[1].split(']')[0]
  const swiftMap = Object.fromEntries(
    [...swiftBlock.matchAll(/"([^"]+)"\s*:\s*"([^"]+)"/g)].map(match => [match[1], match[2]]),
  )

  const androidSource = read('../../modules/nessie-chat/android-ui/Menu.tsx')
  const androidBlock = androidSource.split('const symbols: Readonly<Record<string, Glyph>> = {')[1].split('}')[0]
  const androidMap = Object.fromEntries(
    extractObjectKeys(androidBlock).map(key => {
      const m = androidBlock.match(new RegExp(`['"]?${key}['"]?\\s*:\\s*'([^']+)'`))
      return [key, m?.[1] ?? '']
    }),
  )

  const expected = [...registryIcons, ...EXTRA_MARKS]
  const missingIos = expected.filter(name => !swiftMap[name])
  const missingAndroid = expected.filter(name => !androidMap[name])
  assert.deepEqual(missingIos, [], `missing icons in iOS menuSymbols: ${missingIos.join(', ')}`)
  assert.deepEqual(missingAndroid, [], `missing icons in Android symbols: ${missingAndroid.join(', ')}`)

  for (const [key, symbol] of Object.entries(swiftMap)) {
    assert.match(symbol, /^[a-z0-9]+(\.[a-z0-9]+)*$/, `invalid SF symbol format for ${key}: ${symbol}`)
  }
  for (const [key, glyph] of Object.entries(androidMap)) {
    assert.ok(glyph in materialGlyphs, `unknown MaterialIcons glyph for ${key}: ${glyph}`)
  }
})
