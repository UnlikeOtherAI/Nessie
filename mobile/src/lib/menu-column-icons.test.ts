import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { iconLanes } from '../../modules/nessie-chat/android-ui/menu-lanes'
import type { MenuEntry } from '../../modules/nessie-chat/catalogue.generated'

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

const APPLE_MESSAGES_RESTRICTED = new Set(['message', 'message.fill', 'facetime', 'facetime.fill'])

test('every admin icon and custom menu mark is mapped in both iOS and Android native menus', () => {
  const registrySource = read('../../../admin/src/components/primitives/icons/registry.ts')
  const iconsBlock = registrySource.split('export const ICONS = {')[1].split('} satisfies')[0]
  const registryIcons = [...iconsBlock.matchAll(/^\s*([a-zA-Z0-9_]+)\s*:/gm)]
    .map(match => match[1])
    .filter(name => name !== 'shortcutArrow' && name !== 'd')

  const swiftSource = read('../../modules/nessie-chat/ios/MenuColumnLanes.swift')
  const swiftBlock = swiftSource.split('let menuSymbols: [String: String] = [')[1].split(']')[0]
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

  assert.equal(swiftMap['facebook-messenger'], 'bubble.left')
  assert.equal(swiftMap.facebook, 'bubble.left')

  for (const [key, symbol] of Object.entries(swiftMap)) {
    assert.match(symbol, /^[a-z0-9]+(\.[a-z0-9]+)*$/, `invalid SF symbol format for ${key}: ${symbol}`)
    assert.ok(!APPLE_MESSAGES_RESTRICTED.has(symbol), `restricted Apple symbol ${symbol} used for ${key}`)
  }
  for (const [key, glyph] of Object.entries(androidMap)) {
    assert.ok(glyph in materialGlyphs, `unknown MaterialIcons glyph for ${key}: ${glyph}`)
  }

  const coreGlyphs = '/Library/Developer/CoreSimulator/Volumes/iOS_23F77/Library/Developer/CoreSimulator/Profiles/Runtimes/iOS 26.5.simruntime/Contents/Resources/RuntimeRoot/System/Library/CoreServices/CoreGlyphs.bundle'
  if (existsSync(`${coreGlyphs}/name_availability.plist`) && existsSync('/usr/bin/plutil')) {
    const avail = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', `${coreGlyphs}/name_availability.plist`], { encoding: 'utf8' })) as { symbols: Record<string, string> }
    const aliases = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', `${coreGlyphs}/name_aliases.strings`], { encoding: 'utf8' })) as Record<string, string>
    for (const [key, symbol] of Object.entries(swiftMap)) {
      const resolved = aliases[symbol] ?? symbol
      assert.ok(resolved in avail.symbols || symbol in avail.symbols, `missing CoreGlyphs SF Symbol for ${key}: ${symbol}`)
    }
  }
})

test('Android iconLanes groups the same siblings as iOS menuIconLanes', () => {
  const row = (id: string, kind: string, depth: number, icon?: string): MenuEntry => ({
    id, kind, depth, title: id, icon, commands: [],
  })
  const entries: MenuEntry[] = [
    row('h1', 'header', 0),
    row('o1', 'row', 0),
    row('o2', 'row', 0, 'clock'),
    row('o3', 'fold', 0),
    row('o4', 'row', 1),
    row('h2', 'header', 0),
    row('l1', 'row', 0),
    row('l2', 'row', 0),
    row('l3', 'row', 0),
    row('l4', 'row', 1, 'columns'),
    row('l5', 'row', 1),
  ]
  const mapped = new Set(['clock', 'columns'])
  assert.deepEqual([...iconLanes(entries, name => Boolean(name && mapped.has(name)))].sort(), ['l4', 'l5', 'o1', 'o2'])
})
