import assert from 'node:assert/strict'
import { DEFAULT_NATIVE_SHELL_PRESENTATION } from '../components/native-shell-presentation'
import type { CoreServiceContext, MeResponse } from './contract'
import { FakeClock, FakeSessionModule, faults, IPHONE, meOf, settled, signedIn } from './core-fixtures'
import { ShellChrome } from './navigation/chrome'
import { NavigationController } from './navigation/controller'
import type { Front } from './services/pulse'
import { SessionStore } from './session/store'

export type Sent = { method: string; path: string; body: unknown }
type Reply = (sent: Sent) => Response | Promise<Response>

/** Where a service runs in a test: somebody is signed in, and the test is the server, the clock and the system. */
export const stage = async ({ me = meOf(), front = true }: { me?: MeResponse; front?: boolean } = {}) => {
  const module = new FakeSessionModule()
  const { report, messages } = faults()
  const store = new SessionStore(module, report)
  const chrome = new ShellChrome(DEFAULT_NATIVE_SHELL_PRESENTATION, DEFAULT_NATIVE_SHELL_PRESENTATION)
  const navigation = new NavigationController({ app: 'nessie', layout: IPHONE, locale: 'en-GB', save: () => {} })
  module.prepare('restore', signedIn({ me }))
  await store.restore()
  const session = () => {
    const now = store.session()
    assert.ok(now)
    return now
  }
  chrome.learn(me, 'work')
  navigation.begin(session())

  const clock = new FakeClock()
  const listeners = new Set<(foreground: boolean) => void>()
  const device: Front = { clock, inFront: () => front }
  /** By the path without its query. */
  const answers: Record<string, Reply> = {}
  const sent: Sent[] = []
  const context: CoreServiceContext = {
    session, navigation,
    request: async (path, init = {}) => {
      const one = { method: init.method ?? 'GET', path, body: init.body ?? null }
      sent.push(one)
      const reply = answers[path.split('?', 1)[0] ?? path]
      assert.ok(reply, `The test has no answer for ${path}.`)
      return reply(one)
    },
    onForeground: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  const rest = async (): Promise<void> => {
    await settled()
    await settled()
  }
  return {
    answers, chrome, clock, context, front: device, messages, navigation, report, rest, sent, store,
    /** Whether anything still listens for the front of the app. */
    listening: () => listeners.size,
    learn: (next: MeResponse) => { store.learnMe(session().generation, next) },
    pass: async (milliseconds: number) => {
      clock.advance(milliseconds)
      await rest()
    },
    foreground: async (next: boolean) => {
      for (const listener of [...listeners]) listener(next)
      await rest()
    },
  }
}
