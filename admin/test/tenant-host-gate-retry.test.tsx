import assert from 'node:assert/strict'
import test from 'node:test'

import { AuthSessionApiError, type AdmissionRecovery } from '@nessie/client-core'
import type { MeResponse } from '@nessie/schemas'
import { QueryClient } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'

import { tenantHostKeys } from '../src/facades/team/keys.js'
import { useTenantTeam } from '../src/facades/team/tenant-host.js'
import { TenantHostGate } from '../src/layouts/tenant/TenantHostGate.js'
import { readTenantTeamAnswer, rememberTenantTeamAnswer } from '../src/lib/tenant-team-storage.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import { EntryStageProvider } from '../src/providers/EntryStageProvider.js'
import { SessionQueryClientContext } from '../src/providers/session-query-client.js'
import { ThemeProvider } from '../src/providers/ThemeProvider.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const TENANT_ORIGIN = 'https://acme.nessie.works'
const TENANT_URL = `${TENANT_ORIGIN}/design/channels`
const USER_ID = '44444444-4444-4444-8444-444444444444' as MeResponse['user']['id']
const ORG_ID = 'org_acme'
const TARGET_TEAM_ID = 'team_design'
const OTHER_TEAM_ID = 'team_other'

const validJwt = (): string => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'HS256' })}.${encode({ exp: Math.floor(Date.now() / 1000) + 600 })}.sig`
}

const makeMe = (activeTeamId: string): MeResponse => ({
  auth: { autoRedirectToSso: false, providerId: 'uoa', providerType: 'uoa' },
  context: {
    bootstrapMode: false,
    organizationId: '11111111-1111-4111-8111-111111111111' as MeResponse['context']['organizationId'],
    projectId: '22222222-2222-4222-8222-222222222222' as MeResponse['context']['projectId'],
    teamId: '33333333-3333-4333-8333-333333333333' as MeResponse['context']['teamId'],
  },
  memberships: [],
  session: { issuedAt: '2026-12-20T00:00:00.000Z', sessionId: 'session-1' },
  uoaTeams: [
    {
      active: activeTeamId === TARGET_TEAM_ID,
      interface: 'work',
      label: 'Design',
      organizationId: ORG_ID,
      organizationLabel: 'Acme',
      projectId: 'proj_design',
      teamId: TARGET_TEAM_ID,
    },
    {
      active: activeTeamId === OTHER_TEAM_ID,
      interface: 'work',
      label: 'Other',
      organizationId: ORG_ID,
      organizationLabel: 'Acme',
      projectId: 'proj_other',
      teamId: OTHER_TEAM_ID,
    },
  ],
  user: {
    displayName: 'Ada',
    email: 'ada@acme.test',
    id: USER_ID,
    roleIds: [],
    superAdmin: false,
  },
})

const noopAdmission: AdmissionRecovery = {
  admitted: () => undefined,
  refused: async () => null,
}

const installTenantDom = () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    pretendToBeVisual: true,
    url: TENANT_URL,
  })
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, value: 'visible' })
  Object.defineProperty(dom.window.document, 'hasFocus', { configurable: true, value: () => true })
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    CustomEvent: dom.window.CustomEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    localStorage: dom.window.localStorage,
    navigator: dom.window.navigator,
    StorageEvent: dom.window.StorageEvent,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return {
    dom,
    restore: () => {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
      dom.window.close()
    },
  }
}

const flush = async (ms = 20): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

const makeSession = (overrides: Partial<AuthSessionContextValue>): AuthSessionContextValue => ({
  admission: noopAdmission,
  me: makeMe(OTHER_TEAM_ID),
  readCurrentAccountSlot: () => 'slot-1',
  readCurrentToken: () => validJwt(),
  readCurrentUserId: () => USER_ID,
  refreshAccessToken: async () => validJwt(),
  sessionMode: 'renewable',
  sessionState: 'authenticated',
  switchUoaTeam: async () => { throw new Error('unimplemented') },
  token: validJwt(),
  ...overrides,
} as AuthSessionContextValue)

test('useTenantTeam preserves cached team answer across transient 502 failures and forgets on 403', async (t) => {
  const { dom, restore } = installTenantDom()
  const originalSetTimeout = dom.window.setTimeout.bind(dom.window)
  // Speed up React Query retry delays in this test while still running real timers.
  const fastTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) =>
    originalSetTimeout(fn, typeof delay === 'number' && delay > 25 ? 5 : delay, ...args)) as typeof setTimeout
  t.mock.method(globalThis, 'setTimeout', fastTimeout)

  const address = { origin: TENANT_ORIGIN, slug: 'design', userId: USER_ID }
  rememberTenantTeamAnswer(address, { externalOrgId: ORG_ID, externalTeamId: TARGET_TEAM_ID }, Date.now())

  let fetchCalls = 0
  let mode: '502' | '403' = '502'
  t.mock.method(globalThis, 'fetch', async () => {
    fetchCalls += 1
    if (mode === '502') return new Response('Bad Gateway', { status: 502 })
    return new Response(JSON.stringify({ error: { code: 'FORBIDDEN', message: 'Forbidden' } }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    })
  })

  const Probe = () => {
    useTenantTeam(true, USER_ID)
    return null
  }

  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  const session = makeSession({})

  try {
    await act(async () => {
      root.render(
        createElement(
          SessionQueryClientContext.Provider,
          { value: queryClient },
          createElement(AuthSessionContext.Provider, { value: session }, createElement(Probe)),
        ),
      )
    })
    await flush(120)

    // 1 initial attempt + 3 transient retries = 4 calls total, and cached team stays intact!
    assert.equal(fetchCalls, 4)
    assert.deepEqual(readTenantTeamAnswer(address)?.team, {
      externalOrgId: ORG_ID,
      externalTeamId: TARGET_TEAM_ID,
    })

    // Now test definitive 403: should not retry and must wipe cached answer.
    mode = '403'
    fetchCalls = 0
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: tenantHostKeys.team('acme.nessie.works', 'design') })
    })
    await flush(80)

    assert.equal(fetchCalls, 1)
    assert.equal(readTenantTeamAnswer(address), null)
  } finally {
    await act(async () => { root.unmount() })
    queryClient.clear()
    restore()
  }
})

test('TenantHostGate unlocks switched.current on transient 503 and recovers into app on retry', async () => {
  const { dom, restore } = installTenantDom()
  const originalWindowTimeout = dom.window.setTimeout.bind(dom.window)
  dom.window.setTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) =>
    originalWindowTimeout(fn, typeof delay === 'number' && delay > 25 && delay < 10_000 ? 5 : delay, ...args)) as typeof dom.window.setTimeout

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(tenantHostKeys.resolve('acme.nessie.works'), {
    kind: 'organisation',
    organisation: { externalOrgId: ORG_ID, iconUrl: null, name: 'Acme', slug: 'acme', theme: null },
    signInOrigin: 'https://app.nessie.works',
  })
  queryClient.setQueryData(tenantHostKeys.team('acme.nessie.works', 'design'), {
    team: { externalOrgId: ORG_ID, externalTeamId: TARGET_TEAM_ID },
  })

  let switchAttempts = 0
  let setActiveMe!: (next: MeResponse) => void

  const Harness = () => {
    const [me, setMe] = React.useState<MeResponse>(() => makeMe(OTHER_TEAM_ID))
    setActiveMe = setMe
    const session = React.useMemo(() => makeSession({
      me,
      switchUoaTeam: async () => {
        switchAttempts += 1
        if (switchAttempts === 1) {
          throw new AuthSessionApiError('Service Unavailable', undefined, 503)
        }
        const nextMe = makeMe(TARGET_TEAM_ID)
        setActiveMe(nextMe)
        return { accountSlot: 'slot-1', me: nextMe, token: validJwt() }
      },
    }), [me])

    return createElement(
      SessionQueryClientContext.Provider,
      { value: queryClient },
      createElement(
        AuthSessionContext.Provider,
        { value: session },
        createElement(
          EntryStageProvider,
          null,
          createElement(
            ThemeProvider,
            { renderPending: () => null },
            createElement(
              TenantHostGate,
              null,
              createElement('div', { id: 'tenant-app-mounted' }, 'Welcome to Design'),
            ),
          ),
        ),
      ),
    )
  }

  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)

  try {
    await act(async () => { root.render(createElement(Harness)) })
    await flush(120)

    assert.equal(switchAttempts, 2)
    assert.ok(dom.window.document.getElementById('tenant-app-mounted'))
  } finally {
    await act(async () => { root.unmount() })
    queryClient.clear()
    restore()
  }
})

test('TenantHostGate bounds transient 5xx switch retries and never loops indefinitely', async () => {
  const { dom, restore } = installTenantDom()
  const originalWindowTimeout = dom.window.setTimeout.bind(dom.window)
  dom.window.setTimeout = ((fn: TimerHandler, delay?: number, ...args: unknown[]) =>
    originalWindowTimeout(fn, typeof delay === 'number' && delay > 25 && delay < 10_000 ? 5 : delay, ...args)) as typeof dom.window.setTimeout

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(tenantHostKeys.resolve('acme.nessie.works'), {
    kind: 'organisation',
    organisation: { externalOrgId: ORG_ID, iconUrl: null, name: 'Acme', slug: 'acme', theme: null },
    signInOrigin: 'https://app.nessie.works',
  })
  queryClient.setQueryData(tenantHostKeys.team('acme.nessie.works', 'design'), {
    team: { externalOrgId: ORG_ID, externalTeamId: TARGET_TEAM_ID },
  })

  let switchAttempts = 0
  const session = makeSession({
    me: makeMe(OTHER_TEAM_ID),
    switchUoaTeam: async () => {
      switchAttempts += 1
      throw new AuthSessionApiError('Bad Gateway', undefined, 502)
    },
  })

  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)

  try {
    await act(async () => {
      root.render(
        createElement(
          SessionQueryClientContext.Provider,
          { value: queryClient },
          createElement(
            AuthSessionContext.Provider,
            { value: session },
            createElement(
              EntryStageProvider,
              null,
              createElement(
                ThemeProvider,
                { renderPending: () => null },
                createElement(
                  TenantHostGate,
                  null,
                  createElement('div', { id: 'tenant-app-mounted' }, 'Welcome'),
                ),
              ),
            ),
          ),
        ),
      )
    })
    await flush(150)

    // 1 initial attempt + 3 bounded retries = 4 total attempts, then surfaces unavailable without looping.
    assert.equal(switchAttempts, 4)
    assert.equal(dom.window.document.getElementById('tenant-app-mounted'), null)
  } finally {
    await act(async () => { root.unmount() })
    queryClient.clear()
    restore()
  }
})
