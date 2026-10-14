import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { MeResponse } from '@nessie/schemas'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { TeamQueryProvider } from '../src/providers/TeamQueryProvider'
import { readCacheScope } from '../src/providers/read-cache-policy'
import { READ_CACHE_KEY } from '../src/lib/read-query-cache'
import { activateTeamContent, retireTeamContent, scopedContentStorageKey } from '../src/lib/team-content-context'
import { projectKeys } from '../src/facades/projects/keys'

test('StrictMode keeps admitted hydrated products; real retirement clears them and teardown stops writes', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const me = { user: { id: 'person', roleIds: ['member'], superAdmin: false },
    context: { organizationId: 'org', projectId: 'project', teamId: 'team' },
  } as MeResponse
  const project = { id: '11111111-1111-4111-8111-111111111111',
    organizationId: '22222222-2222-4222-8222-222222222222', name: 'Saved product',
    avatarEmoji: null, avatarAttachmentId: null, memberCount: 1, createdAt: '2026-10-14T00:00:00Z' }
  let client: QueryClient | undefined
  const Capture = () => { client = useQueryClient(); return null }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const draw = () => root.render(h(StrictMode, null,
    h(AuthSessionContext.Provider, { value: { me } as AuthSessionContextValue },
      h(TeamQueryProvider, null, h(Capture)))))
  try {
    activateTeamContent({ apiOrigin: dom.window.location.origin, userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    const key = scopedContentStorageKey(READ_CACHE_KEY)!
    dom.window.localStorage.setItem(key, JSON.stringify({ version: 1,
      scope: readCacheScope(dom.window.location.origin, me),
      entries: [{ key: projectKeys.all, data: [project], updatedAt: Date.now() }],
    }))
    await act(async () => draw())
    assert.deepEqual(client!.getQueryData(projectKeys.all), [project], 'effect replay cannot erase hydrated products')
    await act(async () => retireTeamContent())
    assert.equal(client!.getQueryData(projectKeys.all), undefined, 'real retirement clears admitted memory')
    assert.equal(dom.window.localStorage.getItem(key), null, 'real retirement clears its disk snapshot')
    client!.setQueryData(projectKeys.all, [project])
    await new Promise((done) => setTimeout(done, 1_100))
    assert.equal(dom.window.localStorage.getItem(key), null, 'late data cannot re-save a retired scope')
    await act(async () => root.unmount())
    const snapshot = [...Object.keys(dom.window.localStorage)].map((item) => dom.window.localStorage.getItem(item))
    client!.setQueryData(projectKeys.all, [{ ...project, name: 'Late unmounted data' }])
    await new Promise((done) => setTimeout(done, 1_100))
    const afterUnmount = [...Object.keys(dom.window.localStorage)].map((item) => dom.window.localStorage.getItem(item))
    assert.deepEqual(afterUnmount, snapshot)
  } finally {
    await act(async () => root.unmount())
    client?.clear(); retireTeamContent(); dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
