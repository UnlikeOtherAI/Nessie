import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { NAMES_WITHOUT_AN_ICON } from '../core/navigation/menu-icons'

const testDir = dirname(fileURLToPath(import.meta.url))

const read = (relativePath: string): string =>
  readFileSync(resolve(testDir, relativePath), 'utf8')

const EXTRA_MARKS = [
  'flag', 'user', 'handshake', 'heart', 'circle-check', 'bolt', 'seedling', 'trophy',
  'briefcase', 'box-archive', 'tag', 'face-smile', 'face-meh', 'face-grin-wink',
  'face-grin-beam', 'face-frown', 'face-sad-tear', 'face-meh-blank',
  'facebook-messenger', 'facebook', 'instagram', 'whatsapp', 'icloud',
] as const

const APPLE_MESSAGES_RESTRICTED = new Set(['message', 'message.fill', 'facetime', 'facetime.fill'])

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

/** `plain` of `MenuIcons.kt`, where Android looks a name up. */
const plain = (name: string): string => name.replace(/[-_]/g, '').toLowerCase()
const kotlinSource = read('../../modules/nessie-chat/android/src/main/java/works/nessie/chat/home/MenuIcons.kt')
const designNames = Object.keys(JSON.parse(read('../../../packages/mobile-ui/tokens/icons.json')) as object)
const designIcons = designNames.map(plain)
const androidNames = [...kotlinSource.matchAll(/^ {4}"([^"]+)" to NessieIconName\.(\w+),$/gm)]
  .map(match => ({ name: match[1], icon: match[2] }))
const drawnOnAndroid = new Set([...designIcons, ...androidNames.map(({ name }) => plain(name))])

/** The lists the apps draw: the web's own two, which the app builds from the same modules, and the core's. */
const coreMenus = '../core/navigation/menus'
const controllers = [
  '../../../admin/src/layouts/admin-shell/admin-nav-items.tsx',
  '../../../admin/src/layouts/admin-shell/settings-nav-items.tsx',
  ...readdirSync(resolve(testDir, coreMenus)).filter(file => file.endsWith('.ts')).map(file => `${coreMenus}/${file}`),
]

test('every admin icon and custom menu mark has a symbol in the iOS menus', () => {
  const expected = [...registryIcons, ...EXTRA_MARKS]
  const missingIos = expected.filter(name => !swiftMap[name])
  assert.deepEqual(missingIos, [], `missing icons in iOS menuSymbols: ${missingIos.join(', ')}`)

  assert.equal(swiftMap['facebook-messenger'], 'bubble.left')
  assert.equal(swiftMap.facebook, 'bubble.left')

  for (const [key, symbol] of Object.entries(swiftMap)) {
    assert.match(symbol, /^[a-z0-9]+(\.[a-z0-9]+)*$/, `invalid SF symbol format for ${key}: ${symbol}`)
    assert.ok(!APPLE_MESSAGES_RESTRICTED.has(symbol), `restricted Apple symbol ${symbol} used for ${key}`)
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

test('every admin icon has an icon in the Android menus, or is on the list of names nobody may send', () => {
  assert.ok(androidNames.length > 0, 'the names in MenuIcons.kt were not read')
  for (const { name, icon } of androidNames) {
    assert.ok(designIcons.includes(plain(icon)), `${name} asks for ${icon}, which the design system does not have`)
    assert.ok(!designIcons.includes(plain(name)), `${name} is a name of the design system already`)
  }
  const missing = registryIcons.filter(name => !drawnOnAndroid.has(plain(name)))
  assert.deepEqual(missing.sort(), [...NAMES_WITHOUT_AN_ICON].sort())
})

test('no list sends a name that a platform would leave blank', () => {
  const without: readonly string[] = NAMES_WITHOUT_AN_ICON
  for (const file of controllers) {
    const source = read(file)
    const sent = [...source.matchAll(/\bicon: '([^']+)'/g)].map(match => match[1])
    const blank = sent.filter(name => !swiftMap[name] || !drawnOnAndroid.has(plain(name)))
    assert.deepEqual(blank, [], `${file} sends icons that iOS or Android cannot draw: ${blank.join(', ')}`)
    // A name can also reach a row through a table or a helper, so no literal of these files may be one.
    const named = [...source.matchAll(/'([^'\n]+)'/g)].map(match => match[1]).filter(name => without.includes(name))
    assert.deepEqual(named, [], `${file} names icons that Android cannot draw: ${named.join(', ')}`)
  }
})

test('page help and the workflow canvas send names of the design system, which iOS reads as they are', () => {
  const help = read('../../../admin/src/facades/page-help/model.ts').split('export type HelpIcon =')[1].split('\n')[0]
  const canvas = read('../../../admin/src/pages/admin/native-admin/WorkflowCanvas.ts')
  const sent = [
    ...[...help.matchAll(/'([^']+)'/g)].map(match => match[1]),
    ...[...canvas.matchAll(/\bicon: '([^']+)'/g)].map(match => match[1]),
  ]
  assert.ok(sent.length >= 11, 'the names were not read')
  assert.deepEqual(sent.filter(name => !designNames.includes(name)), [])
})
