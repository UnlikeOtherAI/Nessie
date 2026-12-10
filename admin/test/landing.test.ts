import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { landsInChannels, opensInChannels } from '../src/navigation/landing.js'
import { blockAmbientRefresh, unblockAmbientRefresh } from '../src/providers/ambient-refresh-gate.js'

// docs/standards/admin/first-load.md: the conversation screen's code is asked
// for before the language loads, but only by a document that will land on
// one. The answer comes from the surface registry, before the router exists.

test('a Channels address opens in Channels, with or without a team path', () => {
  for (const pathname of [
    // The landing redirect forwards to Channels.
    '/',
    '/channels',
    '/channels/',
    '/channels/channel-1',
    '/channels/channel-1/threads/thread-1',
    '/channels/channel-1/threads/thread-1/replies/message-1',
    '/channels/channel-1/info/members',
    '/channels/new',
    // The inbox and the unread list are Channels screens: each row opens a conversation.
    '/threads',
    '/unread-messages',
    // An organisation's address carries the team first; the router's basename strips it later.
    '/acme',
    '/acme/',
    '/acme/channels/channel-1',
    '/acme/channels/channel-1/threads/thread-1',
  ]) {
    assert.equal(opensInChannels(pathname), true, pathname)
  }
})

test('sign-in, public and embedded pages never open in Channels', () => {
  for (const pathname of [
    '/login',
    '/bootstrap',
    '/team-archived',
    '/site-agent/embed/0b9f7c1e-0000-4000-8000-000000000000',
    '/site-agent/sign-in/0b9f7c1e-0000-4000-8000-000000000000',
    '/documents/space-1/page-1',
    '/browser-window/session-1',
    '/newsletter/unsubscribe/token-1',
    '/newsletter/subscribe/form-1/done',
    '/contact/form-1',
    '/shared/token-1',
    // The same pages under a team's path.
    '/acme/login',
    '/acme/team-archived',
    '/acme/contact/form-1',
  ]) {
    assert.equal(opensInChannels(pathname), false, pathname)
  }
})

test('a screen of another section does not open in Channels', () => {
  for (const pathname of [
    '/projects',
    '/projects/project-1/board',
    '/knowledge-base',
    '/admin/agents',
    '/settings/profile',
    '/comms/inbox',
    '/search',
    '/family/chat',
    '/acme/projects/project-1/board',
    '/acme/admin/agents/agent-1',
    '/app/family/chat',
  ]) {
    assert.equal(opensInChannels(pathname), false, pathname)
  }
})

type Startup = NonNullable<Parameters<typeof landsInChannels>[1]>
const startup = (
  sessionState: ReturnType<Startup>['sessionState'],
  teamInterface?: string,
): Startup => () => ({
  me: teamInterface ? { context: { teamInterface } } as ReturnType<Startup>['me'] : null,
  sessionState,
})

test('only a session that can reach a conversation lands on one', () => {
  // Painting from a remembered work session, and still restoring one: both land there.
  assert.equal(landsInChannels('/channels/channel-1', startup('authenticated', 'work')), true)
  assert.equal(landsInChannels('/', startup('loading')), true)
  // A device that was signed out lands on sign-in, whatever the address.
  assert.equal(landsInChannels('/channels/channel-1', startup('unauthenticated')), false)
  assert.equal(landsInChannels('/', startup('unauthenticated')), false)
  // A family's Channels addresses forward to its own screens (SectionFeatureGate).
  assert.equal(landsInChannels('/channels/channel-1', startup('authenticated', 'family')), false)
  assert.equal(landsInChannels('/', startup('authenticated', 'family')), false)
})

test('an address outside Channels never reads the session', () => {
  const never: Startup = () => { throw new Error('read the session for an address that cannot land in Channels') }
  assert.equal(landsInChannels('/login', never), false)
  assert.equal(landsInChannels('/projects/project-1/board', never), false)
})

test('the device’s own signed-out marker is what the entry script reads', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => { values.delete(key) },
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
  const host = globalThis as { localStorage?: unknown }
  const previous = Object.getOwnPropertyDescriptor(host, 'localStorage')
  Object.defineProperty(host, 'localStorage', { configurable: true, value: storage })
  try {
    assert.equal(landsInChannels('/channels/channel-1'), true)
    blockAmbientRefresh()
    assert.equal(landsInChannels('/channels/channel-1'), false)
    unblockAmbientRefresh()
    assert.equal(landsInChannels('/channels/channel-1'), true)
  } finally {
    if (previous) Object.defineProperty(host, 'localStorage', previous)
    else delete host.localStorage
  }
})

test('native phone Channels menu and native chat shells skip eager web ChannelsPage preload', () => {
  const host = globalThis as { window?: unknown }
  const previous = Object.getOwnPropertyDescriptor(host, 'window')
  const withShell = (shell: Record<string, unknown>, fn: () => void) => {
    Object.defineProperty(host, 'window', {
      configurable: true,
      value: {
        location: { origin: 'https://app.nessie.works' },
        ReactNativeWebView: { postMessage: () => undefined },
        __nessieNativeShell: shell,
      },
    })
    try { fn() } finally {
      if (previous) Object.defineProperty(host, 'window', previous)
      else delete host.window
    }
  }
  // Native phone landing on `/` or `/channels` opens the Channels menu first, not ChannelsPage.
  withShell({ platform: 'ios', formFactor: 'phone' }, () => {
    assert.equal(landsInChannels('/', startup('authenticated', 'work')), false)
    assert.equal(landsInChannels('/channels', startup('authenticated', 'work')), false)
    // Deep-linking directly into a web conversation still preloads ChannelsPage.
    assert.equal(landsInChannels('/channels/channel-1', startup('authenticated', 'work')), true)
  })
  // Native chat shells draw Channels and conversations natively, so never preload web ChannelsPage.
  withShell({ platform: 'ios', formFactor: 'phone', chatPreview: 2, chatApiOrigin: 'https://app.nessie.works' }, () => {
    assert.equal(landsInChannels('/channels/channel-1', startup('authenticated', 'work')), false)
    assert.equal(landsInChannels('/', startup('authenticated', 'work')), false)
  })
})

test('the entry script starts the conversation screen before the language, and never waits for it', () => {
  const main = readFileSync(fileURLToPath(new URL('../src/main.tsx', import.meta.url)), 'utf8')
  const start = main.indexOf('if (landsInChannels()) preloadChannelsPage()')
  assert.ok(start > 0, 'main.tsx starts the conversation screen for a document that lands on one')
  assert.ok(start < main.indexOf('await initializeLocalization()'), 'before the language, so the two download together')
  // The screen's code imports the entry module, so awaiting it there would never finish.
  assert.doesNotMatch(main, /await\s+preloadChannelsPage/)
})
