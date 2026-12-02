import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { URL, fileURLToPath } from 'node:url'

// The iPhone's card dispatcher is Swift, so these checks read the sources: the Swift catalogue must
// stay the web catalogue, every component needs exactly one native disposition, and the message text
// must never be drawn beside a card that says the same thing.
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const ios = (name: string) => read(`../../modules/nessie-chat/ios/${name}`)
const schemas = (name: string) => read(`../../../packages/schemas/src/${name}`)

const pairs = (source: string, open: string, close: string): [string, string][] => {
  const body = source.slice(source.indexOf(open) + open.length)
  return [...body.slice(0, body.indexOf(close)).matchAll(/["']?([A-Za-z_]+)["']?\s*[:,]\s*["']([A-Za-z]+)["']/g)]
    .map(match => [match[1], match[2]])
}
const strings = (source: string, open: string, close: string): string[] => {
  const body = source.slice(source.indexOf(open) + open.length)
  return [...body.slice(0, body.indexOf(close)).matchAll(/["']([A-Za-z]+)["']/g)].map(match => match[1])
}

const webParts = pairs(schemas('chat-surface-wire.ts'), 'chatComponentMessageParts = {', '} as const')
const webKinds = pairs(schemas('chat-surface-wire.ts'), 'chatComponentCardKinds = {', '} as const')
const swiftCatalogue = ios('ChatCardCatalogue.swift')
const swiftParts = [...swiftCatalogue.slice(swiftCatalogue.indexOf('static let messageParts'),
  swiftCatalogue.indexOf('/// `metadata.card.kind`')).matchAll(/\("([A-Za-z]+)", "([A-Za-z]+)"\)/g)]
  .map(match => [match[1], match[2]])
const swiftKinds = [...swiftCatalogue.slice(swiftCatalogue.indexOf('static let cardKinds'),
  swiftCatalogue.indexOf('static let known')).matchAll(/"([a-z_]+)": "([A-Za-z]+)"/g)].map(match => [match[1], match[2]])

const displayed = strings(ios('NativeDisplayCards.swift'), 'static let handles: Set<String> = [', ']')
const interactive = strings(ios('NativeInteractiveChatCard.swift'), 'static let handles: Set<String> = [', ']')
// Components that change something: the actionable-card work owns them, and until it draws one the
// web conversation does.
const mutating = ['AgentCard', 'Approval', 'AppSetup', 'ContinueRun', 'RestartRun', 'Permissions', 'ConnectComms',
  'ConnectEmail', 'Outcome', 'ResearchNotice', 'WorkflowRun']

test('the Swift catalogue lists the web components in the web order', () => {
  assert.equal(webParts.length, 27)
  assert.deepEqual(swiftParts, webParts)
  assert.deepEqual(swiftKinds, webKinds)
})

test('every catalogue component has one disposition and display cards never change anything', () => {
  const all = new Set([...webParts, ...webKinds].map(([, component]) => component))
  assert.equal(all.size, 31)
  for (const name of displayed) assert.ok(all.has(name), `${name} is not a catalogue component`)
  for (const name of mutating) assert.ok(all.has(name), `${name} is not a catalogue component`)
  assert.deepEqual(displayed.filter(name => mutating.includes(name)), [])
  // Everything else is drawn from the Basic catalogue by the A2UI renderer.
  const rest = [...all].filter(name => !displayed.includes(name) && !mutating.includes(name))
  assert.deepEqual(rest, ['IntegrationResults'])
  for (const name of interactive) assert.ok(mutating.includes(name), `${name} is drawn as an interactive card`)
})

test('text that a card replaces matches the web and is kept when the card is only a hand-off', () => {
  const web = read('../../../admin/src/components/features/channels/ChatMessageSurface.tsx')
  const webReplaced = strings(web, 'const replacesText = new Set<ChatComponentName>([', '])')
  const replacing = strings(swiftCatalogue, 'static let replacing: Set<String> = [', ']')
  assert.deepEqual(replacing.filter(name => webReplaced.includes(name)), webReplaced)
  assert.deepEqual(replacing.filter(name => !webReplaced.includes(name)).sort(), ['RecordList', 'Table', 'VoiceCall'])
  const dispatcher = ios('ChatCards.swift')
  assert.match(dispatcher,
    /static func replacesText[\s\S]*draws\(\$0\) && ChatCardCatalogue\.replacing\.contains\(\$0\)/)
  assert.match(ios('ChatConversation.swift'), /!m\["content"\]\.text\.isEmpty && !ChatCards\.replacesText\(m\)/)
})

test('a part this build cannot draw, or a graph naming one, hands the conversation to the web', () => {
  const dispatcher = ios('ChatCards.swift')
  assert.match(dispatcher, /plan\.unknown > 0 \|\| plan\.components\.contains \{ !Self\.draws\(\$0\) \}/)
  assert.match(dispatcher, /credits_exhausted/)
  assert.match(swiftCatalogue, /unknown: ordered\.filter \{ !known\.contains\(\$0\) \}\.count/)
})

test('native cards use the work surface palette and never a fixed system material', () => {
  for (const name of ['ChatCardShell.swift', 'NativeDisplayCards.swift', 'NativeLiveCards.swift',
    'NativeListCards.swift', 'IntegrationChatCards.swift']) {
    const source = ios(name)
    assert.doesNotMatch(source, /thinMaterial|\.ultraThin|Color\.white|Color\.black|Color\(red:/, name)
    assert.doesNotMatch(source, /Text\("/, `${name} must localise every visible string through L()`)
  }
})

test('every localised string the cards use exists in the native catalogue', () => {
  const catalogue = JSON.parse(ios('NativeChat.xcstrings')) as { strings: Record<string, unknown> }
  for (const name of ['ChatCardShell.swift', 'NativeDisplayCards.swift', 'NativeLiveCards.swift',
    'NativeListCards.swift', 'IntegrationChatCards.swift', 'ChatCards.swift']) {
    for (const [, key] of ios(name).matchAll(/\bL\(\s*"([^"\\]+)"\s*\)/g)) {
      assert.ok(Object.hasOwn(catalogue.strings, key), `${name} uses missing key ${key}`)
    }
  }
})
