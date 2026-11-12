import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { ApiClientProvider } from '@nessie/client-core'
import { QueryClientProvider, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { makeMe } from '../e2e/live-entitlements/data'
import { useSessionMe, useUpdatePreferences } from '../src/facades/auth/hooks'
import { useNavigationSections } from '../src/facades/auth/navigation-sections'
import { authKeys } from '../src/facades/auth/keys'
import { createApiClient } from '../src/lib/api-client'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { TeamQueryProvider } from '../src/providers/TeamQueryProvider'
import { deferred, foundationsClient, foundationsDom, settle } from './support/admin-foundations-dom'

test('nested team preferences cancel the session poll and serialize with outer preferences', async t => {
  void createRoot // Explicit UI-runner classification; this test mounts the real providers.
  const view = foundationsDom()
  const session = foundationsClient()
  let team: QueryClient | undefined
  const me = makeMe()
  const stale = deferred<Response>()
  const writes: { path: string; body: unknown; answer: ReturnType<typeof deferred<Response>> }[] = []
  let reads = 0
  t.mock.method(globalThis, 'fetch', (path: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const answer = deferred<Response>()
      writes.push({ path, body: JSON.parse(String(init.body)), answer })
      return answer.promise
    }
    reads += 1
    return stale.promise
  })
  const applied: unknown[] = []
  const auth = { me, token: null,
    applyMeResponse: async (value: unknown) => { applied.push(value) } } as AuthSessionContextValue
  let outer!: ReturnType<typeof useUpdatePreferences>
  let inner!: ReturnType<typeof useUpdatePreferences>
  let navigation!: ReturnType<typeof useNavigationSections>
  const Outer = () => { useSessionMe(); outer = useUpdatePreferences(); return h(TeamQueryProvider, null, h(Inner)) }
  const Inner = () => {
    team = useQueryClient()
    useSessionMe()
    inner = useUpdatePreferences()
    navigation = useNavigationSections()
    return null
  }
  const order = { shared: ['projects', 'channels', 'agents'], personal: ['documents'] }
  const response = (preferences: object) => ({ ...me, user: { ...me.user, preferences } })
  const answer = (index: number, value: unknown) => act(async () => {
    writes[index].answer.resolve(new Response(JSON.stringify({ data: value }))); await settle()
  })
  try {
    activateTeamContent({ apiOrigin: 'https://app.example', userId: me.user.id,
      organizationId: me.context.organizationId, teamId: me.context.teamId })
    const api = createApiClient('original-bearer')
    await act(async () => view.root.render(h(QueryClientProvider, { client: session },
      h(AuthSessionContext.Provider, { value: auth }, h(ApiClientProvider, { client: api }, h(Outer))))))
    assert.notEqual(team, session)
    await act(async () => { void session.refetchQueries({ queryKey: authKeys.me }); await settle() })
    assert.equal(reads, 1, 'both observers share one /me read')
    await act(async () => { inner.mutate({ focusModeEnabled: true }); await settle() })
    const saved = response({ focusModeEnabled: true })
    await answer(0, saved)
    await act(async () => { stale.resolve(new Response(JSON.stringify({ data: me }))); await settle() })
    assert.deepEqual(session.getQueryData(authKeys.me), saved)
    assert.deepEqual(applied.at(-1), saved, 'a stale poll cannot undo the acknowledged preference')
    assert.equal(team!.getQueryData(authKeys.me), undefined, 'the team client owns no duplicate session read')

    await act(async () => { outer.mutate({ focusModeEnabled: false }); navigation.save(order); await settle() })
    assert.equal(writes.length, 2, 'navigation waits behind the outer preference mutation')
    await answer(1, response({ focusModeEnabled: false }))
    assert.equal(writes.length, 3)
    assert.equal(writes[2].path, '/api/auth/me/navigation-sections')
    assert.deepEqual(writes[2].body, { teamId: me.context.teamId, order })
    const ordered = response({ focusModeEnabled: false, navigationSections: { [me.context.teamId]: order } })
    await answer(2, ordered)
    assert.deepEqual(session.getQueryData(authKeys.me), ordered)
    assert.equal(session.getMutationCache().getAll().length, 3)
    assert.equal(team!.getMutationCache().getAll().length, 0)
  } finally { await view.close(); session.clear(); team?.clear(); retireTeamContent() }
})
