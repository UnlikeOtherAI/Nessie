import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { MeResponse } from '@nessie/schemas'
import { AuthSessionApiError, type SessionPayload } from '@nessie/client-core'
import type { AuthSessionContextValue } from '../src/providers/auth-session-context'
import type { useTeamSelect } from '../src/layouts/admin-shell/useTeamSelect'
import { initializeTestLocalization } from './support/localization-assertions'
import { retireAppQueryClient } from './support/app-query-client'

const target = { organizationId: 'target-org', projectId: '', teamId: 'target-team',
  label: 'UnlikeOtherAI', uoaTeam: true }
// An explicit built-in theme: the appearance boundary resolves it without the
// theme catalogue or the organisation, so the picker beneath it mounts.
const payload = (userId: string): SessionPayload => ({ token: `test-${userId}`, me: {
  user: { id: userId, preferences: { theme: 'nessie' } }, auth: { providerId: 'uoa', providerType: 'uoa' },
  context: { organizationId: 'local-org', projectId: 'local-project', teamId: 'local-team' },
  uoaTeams: [{ ...target, active: true }],
} as unknown as MeResponse })
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

test('source selection never transfers an old account attempt or its error to a replacement account', {
  timeout: 20_000,
}, async () => {
  await initializeTestLocalization()
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://rafiki.nessie.works/rafiki/channels', pretendToBeVisual: true,
  })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  const values = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element,
    IS_REACT_ACT_ENVIRONMENT: true }
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const { act, createElement: h } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider } = await import('@nessie/client-core')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context')
  const { ThemeProvider } = await import('../src/providers/ThemeProvider')
  const { useTeamSelect: useSelect } = await import('../src/layouts/admin-shell/useTeamSelect')
  const { TeamOpeningProvider } = await import('../src/layouts/admin-shell/TeamOpeningProvider')
  const previousFetch = globalThis.fetch
  const requests: string[] = []
  globalThis.fetch = async input => {
    requests.push(new URL(String(input), 'https://api.nessie.works').pathname)
    return Response.json({ data: { kind: null } })
  }
  const api = { get: async () => ({}) } as unknown as Parameters<typeof ApiClientProvider>[0]['client']
  try {
    for (const differentSlot of [false, true]) for (const stage of ['account-row', 'entry', 'switch', 'switch-error', 'reconcile',
      'reconcile-error'] as const) {
      const intentional = stage === 'account-row'
      const desiredSlot = differentSlot ? 'bbbbbbbbbbbbbbbb' : 'aaaaaaaaaaaaaaaa'
      if (intentional) Object.defineProperty(dom.window, 'ReactNativeWebView', { configurable: true,
        value: { postMessage: () => undefined } })
      let userId = stage === 'entry' ? 'account-b' : 'account-a'
      let slot = stage === 'entry' && differentSlot ? 'bbbbbbbbbbbbbbbb' : 'aaaaaaaaaaaaaaaa'
      let switches = 0
      let reconciles = 0
      let done = 0
      const switched = deferred<void>()
      const reconciled = deferred<SessionPayload>()
      const auth = { me: payload('account-a').me, sessionState: 'authenticated', startupSettled: true,
        sessionMode: 'renewable',
        token: 'source-token', readCurrentUserId: () => userId, readCurrentAccountSlot: () => slot,
        readCurrentToken: () => 'source-token',
        switchAccount: async () => { userId = 'account-b'; slot = desiredSlot },
        // The target is the held sign-in's active UOA team. The API directs
        // the picker to perform an ordinary session rotation in this case.
        recoveryExchange: async () => { throw new AuthSessionApiError('Own team', 'TEAM_SESSION_OWN_TEAM', 409) },
        switchUoaTeam: async () => {
          switches++
          if (intentional) return
          if (stage.startsWith('reconcile')) throw new Error('ambiguous switch response')
          await switched.promise
        },
        reconcileSession: async () => { reconciles++; return reconciled.promise },
      } as unknown as AuthSessionContextValue
      let select: ReturnType<typeof useTeamSelect> | undefined
      const Harness = () => { select = useSelect({ activeTeamId: 'source-team', onDone: () => { done++ } }); return null }
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
      const container = dom.window.document.createElement('div')
      dom.window.document.body.appendChild(container)
      const root = createRoot(container)
      try {
        // As the app nests them: the opening attempt above the appearance boundary.
        await act(async () => root.render(h(QueryClientProvider, { client: queryClient },
          h(AuthSessionContext.Provider, { value: auth }, h(ApiClientProvider, { client: api },
            h(TeamOpeningProvider, null, h(ThemeProvider, null, h(MemoryRouter, null, h(Harness)))))))))
        // The appearance boundary mounts the picker once the address has resolved.
        for (let turn = 0; turn < 400 && !select; turn += 1) {
          await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
        }
        assert.ok(select)
        let pending!: Promise<void>
        await act(async () => {
          pending = select!.select(intentional ? { ...target, account: { userId: 'account-b', slot: desiredSlot,
            providerId: 'uoa', email: 'b@example.test', landsHere: false } } : target)
        })
        assert.equal(switches, stage === 'entry' ? 0 : 1, `${stage}: reached the expected switch stage`)
        assert.equal(reconciles, stage.startsWith('reconcile') ? 1 : 0, `${stage}: reached the expected recovery stage`)
        userId = 'account-b'
        if (differentSlot) slot = 'bbbbbbbbbbbbbbbb'
        await act(async () => {
          if (stage === 'switch') switched.resolve()
          if (stage === 'switch-error') switched.reject(new Error('late A switch error'))
          if (stage === 'reconcile') reconciled.resolve(payload('account-b'))
          if (stage === 'reconcile-error') reconciled.reject(new Error('late A reconcile error'))
          await pending
        })
        assert.equal(switches, stage === 'entry' ? 0 : 1, `${stage}: stale render cannot mutate B`)
        assert.equal(reconciles, stage.startsWith('reconcile') ? 1 : 0)
        assert.equal(done, intentional ? 1 : 0, `${stage}: only a deliberately selected B may land B`)
        assert.equal(select.error, null, `${stage}: A cannot publish its failure into B's picker`)
        assert.equal(select.openingTeam, null)
        assert.equal(requests.filter(path => /address|authorize|tenant-handoff/.test(path)).length, 0)
      } finally {
        await act(async () => root.unmount())
        queryClient.clear()
        container.remove()
        Reflect.deleteProperty(dom.window, 'ReactNativeWebView')
      }
    }
  } finally {
    await retireAppQueryClient()
    globalThis.fetch = previousFetch
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
  }
})
