import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { ApiClientProvider, createSessionMutationCoordinator } from '@nessie/client-core'
import { NativeShellBridge } from '../src/bridges/NativeShellBridge'
import { createApiClient } from '../src/lib/api-client'
import { NATIVE_PUSH_TOKEN_EVENT, NATIVE_PUSH_UNREGISTER_EVENT } from '../src/lib/native-push-registration'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { performTerminalSessionLogout } from '../src/providers/terminal-session-logout'
import { deferred, foundationsDom, settle } from './support/admin-foundations-dom'

for (const pendingRegistration of [false, true]) {
  test(`actual native bridge deletes with captured bearer after immediate retirement (pending=${pendingRegistration})`, async t => {
    void createRoot
    const view = foundationsDom()
    Object.assign(view.dom.window, { ReactNativeWebView: { postMessage: () => undefined } })
    const posted = deferred<Response>()
    const requests: { path: string; init?: RequestInit }[] = []
    let inactiveAt: Date | null = null
    t.mock.method(globalThis, 'fetch', (path: string, init?: RequestInit) => {
      requests.push({ path, init })
      if (init?.method === 'POST') return posted.promise
      assert.equal(path, '/api/devices/installation%2Ftoken')
      inactiveAt = new Date()
      return Promise.resolve(new Response(null, { status: 204 }))
    })
    let refreshes = 0
    let cleared = false
    const coordinator = createSessionMutationCoordinator({
      applySession: () => assert.fail('logout cannot adopt a replacement session'),
      clearLocal: () => { cleared = true; retireTeamContent() },
      clearSession: () => undefined,
      refresh: async () => { refreshes += 1; return null },
    })
    const auth = { sessionMode: 'renewable', token: 'ending-account' } as AuthSessionContextValue
    try {
      activateTeamContent({ apiOrigin: 'https://app.example', userId: 'one', organizationId: 'org', teamId: 'team' })
      const client = createApiClient('ending-account', coordinator.refresh)
      await act(async () => view.root.render(h(MemoryRouter, null,
        h(AuthSessionContext.Provider, { value: auth }, h(ApiClientProvider, { client }, h(NativeShellBridge))))))
      const emitToken = () => view.dom.window.dispatchEvent(new view.dom.window.CustomEvent(NATIVE_PUSH_TOKEN_EVENT,
        { detail: { token: 'installation/token', platform: 'android' } }))
      await act(async () => { emitToken(); await settle() })
      const finishRegistration = () => posted.resolve(new Response(JSON.stringify({ data: {
        ownershipProof: 'installation-proof-that-is-long-enough',
      } })))
      if (!pendingRegistration) await act(async () => { finishRegistration(); await settle() })
      let logout!: Promise<void>
      await act(async () => {
        logout = performTerminalSessionLogout({ currentBearer: auth.token, isNative: true,
          terminate: coordinator.terminate,
          unregisterNative: () => new Promise(resolve => view.dom.window.dispatchEvent(
            new view.dom.window.CustomEvent(NATIVE_PUSH_UNREGISTER_EVENT, { detail: { complete: resolve } }))),
          logout: async bearer => { assert.equal(bearer, 'ending-account') },
        })
        assert.equal(cleared, true, 'local clearing remains synchronous')
        emitToken()
        await settle()
      })
      if (pendingRegistration) {
        assert.equal(requests.length, 1, 'the tombstone waits for the registration response')
        await act(async () => { finishRegistration(); await settle() })
      }
      await act(async () => { await logout })
      assert.equal(requests.length, 2, 'late native events cannot re-register the ended owner')
      assert.equal(requests[1].init?.method, 'DELETE')
      assert.equal(requests[1].init?.credentials, 'omit')
      assert.equal(new Headers(requests[1].init?.headers).get('authorization'), 'Bearer ending-account')
      assert.ok(inactiveAt, 'the HTTP boundary received the deletion; this is not PostgreSQL coverage')
      assert.equal(refreshes, 0)
    } finally { await view.close(); retireTeamContent() }
  })
}
