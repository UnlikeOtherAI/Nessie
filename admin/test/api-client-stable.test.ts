import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { ApiClientProvider, useApiClient } from '../src/providers/ApiClientProvider'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import type { ApiClient } from '@nessie/client-core'

test('settling a credential keeps the API facade identity and dependent effects stable', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://fixture.nessie.works/design/admin/agents' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  const clients: ApiClient[] = []
  let mounts = 0
  const Probe = () => {
    const client = useApiClient()
    clients.push(client)
    useEffect(() => { mounts += 1 }, [client])
    return null
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const draw = (token: string | null) => root.render(h(AuthSessionContext.Provider, {
    value: { token, sessionMode: 'renewable', refreshAccessToken: async () => token,
      admission: { admitted: () => undefined, refused: async () => null } } as unknown as AuthSessionContextValue,
  }, h(ApiClientProvider, null, h(Probe))))
  try {
    activateTeamContent({ apiOrigin: dom.window.location.origin, userId: 'reader', organizationId: 'org', teamId: 'team' })
    await act(async () => draw(null))
    await act(async () => draw('first'))
    await act(async () => draw('renewed'))
    assert.equal(mounts, 1)
    assert.ok(clients.length >= 3)
    assert.ok(clients.every((client) => client === clients[0]))
    const retired = clients[0]
    await act(async () => {
      activateTeamContent({ apiOrigin: dom.window.location.origin, userId: 'reader', organizationId: 'org', teamId: 'next' })
    })
    assert.notEqual(clients.at(-1), retired, 'a team boundary retires the facade')
    await assert.rejects(retired.get('/api/retired-team'), { name: 'AbortError' })
  } finally {
    await act(async () => root.unmount())
    retireTeamContent()
    dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
