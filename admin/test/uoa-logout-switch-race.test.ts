import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { AuthSessionApi, SessionMutationCoordinator } from '@nessie/client-core'
import type { MeResponse, SignedInAccount } from '@nessie/schemas'
import { createImportedSessionApplyTracker } from '../src/lib/imported-session-policy'
import { useSessionLogout, type SignOutOutcome } from '../src/providers/useSessionLogout'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
const sourceMe = () => ({ auth: { providerType: 'uoa' }, user: { id: 'source-person' },
  session: { sessionId: 'source-session' } }) as unknown as MeResponse

for (const stage of ['upstream', 'accounts'] as const) {
  test(`UOA logout preserves account switched during delayed ${stage}`, async () => {
    const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
    const saved = new Map<string, PropertyDescriptor | undefined>()
    for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
      navigator: dom.window.navigator, localStorage: dom.window.localStorage,
      IS_REACT_ACT_ENVIRONMENT: true })) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
      Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
    }
    const remote = deferred<void>()
    const accounts = deferred<SignedInAccount[]>()
    const accountSlotRef = { current: 'source-slot' as string | null }
    const meRef = { current: sourceMe() as MeResponse | null }
    let terminations = 0
    let switches = 0
    let listCalls = 0
    let logout!: () => Promise<SignOutOutcome>
    const authApi = { logout: async (_token: string | null, choice: unknown) => {
      assert.deepEqual(choice, { accountSlot: 'source-slot', requireConfirmation: true })
      return remote.promise
    } } as unknown as AuthSessionApi
    const Probe = () => {
      logout = useSessionLogout({ accountSlotRef, authApi, meRef,
        importedApplyTracker: createImportedSessionApplyTracker(),
        readSessionCredential: () => ({ token: 'source-access', mode: 'renewable' }),
        listSignedInAccounts: async () => { listCalls += 1; return accounts.promise },
        switchAccount: async () => { switches += 1; throw new Error('must preserve selected account') },
        sessionMutations: { terminate: async () => { terminations += 1 } } as unknown as SessionMutationCoordinator,
      })
      return null
    }
    const root = createRoot(dom.window.document.getElementById('root')!)
    try {
      await act(async () => { root.render(createElement(Probe)) })
      const pending = logout()
      if (stage === 'accounts') {
        remote.resolve()
        for (let attempts = 0; listCalls === 0 && attempts < 20; attempts += 1) await Promise.resolve()
        assert.equal(listCalls, 1)
      }
      accountSlotRef.current = 'other-slot'
      meRef.current = { ...sourceMe(), session: { sessionId: 'other-session', issuedAt: new Date().toISOString() } }
      remote.resolve()
      accounts.resolve([])
      assert.equal(await pending, 'switched')
      assert.equal(terminations, 0)
      assert.equal(switches, 0)
    } finally {
      await act(async () => root.unmount())
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
      dom.window.close()
    }
  })
}
