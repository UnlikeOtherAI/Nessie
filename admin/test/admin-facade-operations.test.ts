import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { useCreatePolicyRule, useDeletePolicyRule } from '../src/facades/policy/hooks'
import { policyKeys } from '../src/facades/policy/keys'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { makeMe } from '../e2e/live-entitlements/data'

test('policy facade requires super-admin authority and invalidates only after successful commands', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity },
  } })
  let calls = 0
  let refuse = false
  const api = { post: async () => { calls += 1; if (refuse) throw new Error('refused'); return {} },
    delete: async () => { calls += 1; if (refuse) throw new Error('refused'); return null } } as unknown as ApiClient
  const root = createRoot(dom.window.document.getElementById('root')!)
  let create: ReturnType<typeof useCreatePolicyRule>
  let remove: ReturnType<typeof useDeletePolicyRule>
  const Harness = () => { create = useCreatePolicyRule(); remove = useDeletePolicyRule(); return null }
  const draw = (role: string, superAdmin = false) => {
    const me = makeMe(role)
    root.render(h(QueryClientProvider, { client },
      h(ApiClientProvider, { client: api }, h(AuthSessionContext.Provider, {
        value: { me: { ...me, user: { ...me.user, superAdmin } } } as AuthSessionContextValue,
      }, h(Harness)))))
  }
  const input = { resourceType: 'agent', action: 'view', effect: 'allow', bindings: [] }
  try {
    activateTeamContent({ apiOrigin: 'https://api.example', userId: 'person', organizationId: 'org', teamId: 'team' })
    await act(async () => draw('member'))
    await act(async () => { await assert.rejects(create!.mutateAsync(input), { code: 'FORBIDDEN' }) })
    await act(async () => { await assert.rejects(remove!.mutateAsync('rule'), { code: 'FORBIDDEN' }) })
    await act(async () => draw('admin'))
    await act(async () => { await assert.rejects(create!.mutateAsync(input), { code: 'FORBIDDEN' }) })
    await act(async () => { await assert.rejects(remove!.mutateAsync('rule'), { code: 'FORBIDDEN' }) })
    assert.equal(calls, 0)
    await act(async () => draw('admin', true))
    client.setQueryData(policyKeys.page, [])
    refuse = true
    await act(async () => { await assert.rejects(create!.mutateAsync(input), /refused/) })
    assert.equal(client.getQueryState(policyKeys.page)?.isInvalidated, false)
    refuse = false
    await act(async () => { await create!.mutateAsync(input) })
    assert.equal(client.getQueryState(policyKeys.page)?.isInvalidated, true)
    client.setQueryData(policyKeys.page, [])
    await act(async () => { await remove!.mutateAsync('rule') })
    assert.equal(client.getQueryState(policyKeys.page)?.isInvalidated, true)
    assert.equal(calls, 3)
  } finally {
    await act(async () => root.unmount()); client.clear(); retireTeamContent(); dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
