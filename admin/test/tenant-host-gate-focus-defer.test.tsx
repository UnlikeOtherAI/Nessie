import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM, VirtualConsole } from 'jsdom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type SessionPayload, type SwitchUoaTeamInput } from '@nessie/client-core'
import type { MeResponse } from '@nessie/schemas'

import { initializeTestLocalization } from './support/localization-assertions.js'

type Timer = { at: number; callback: () => void; id: number }

const TARGET_ORG_ID = 'uoa-org-acme'
const TARGET_TEAM_ID = 'uoa-team-design'
const OTHER_TEAM_ID = 'uoa-team-sales'

const makeMe = (activeTeamId: string): MeResponse => ({
  user: {
    id: 'user-1',
    email: 'ada@acme.example',
    name: 'Ada Lovelace',
    role: 'ADMIN',
    avatarUrl: null,
    preferences: { theme: 'sandstone' },
  },
  context: {
    organizationId: 'local-org-1',
    teamId: activeTeamId === TARGET_TEAM_ID ? 'local-team-design' : 'local-team-sales',
    projectId: 'local-project-1',
    teamRole: 'ADMIN',
  },
  auth: {
    providerType: 'uoa',
    providerId: 'uoa-provider-1',
  },
  uoaTeams: [
    {
      organizationId: TARGET_ORG_ID,
      organizationName: 'Acme',
      teamId: TARGET_TEAM_ID,
      teamName: 'Design',
      active: activeTeamId === TARGET_TEAM_ID,
      avatarImageUrl: null,
    },
    {
      organizationId: TARGET_ORG_ID,
      organizationName: 'Acme',
      teamId: OTHER_TEAM_ID,
      teamName: 'Sales',
      active: activeTeamId === OTHER_TEAM_ID,
      avatarImageUrl: null,
    },
  ],
} as unknown as MeResponse)

const HOSTNAME = 'acme.nessie.example'
const URL_STRING = `https://${HOSTNAME}/design/channels`

const mountGate = async (options: {
  initialFocused: boolean
  initialVisibility: DocumentVisibilityState
  switchImpl: (input: SwitchUoaTeamInput) => Promise<SessionPayload>
}) => {
  await initializeTestLocalization()
  const errors: string[] = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', (error) => errors.push(error.message))
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    pretendToBeVisual: true,
    url: URL_STRING,
    virtualConsole,
  })

  let now = 0
  let nextId = 1
  let timers: Timer[] = []
  dom.window.setTimeout = ((callback: () => void, delay = 0) => {
    const id = nextId++
    timers.push({ at: now + delay, callback, id })
    return id
  }) as unknown as typeof dom.window.setTimeout
  dom.window.clearTimeout = ((id: number) => {
    timers = timers.filter((timer) => timer.id !== id)
  }) as unknown as typeof dom.window.clearTimeout

  let focused = options.initialFocused
  let visibility: DocumentVisibilityState = options.initialVisibility
  Object.defineProperty(dom.window.document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  })
  dom.window.document.hasFocus = () => focused

  const globals = {
    window: dom.window,
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    navigator: dom.window.navigator,
    localStorage: dom.window.localStorage,
    matchMedia: () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  Object.defineProperty(dom.window, 'matchMedia', {
    configurable: true,
    value: globals.matchMedia,
    writable: true,
  })

  const React = await import('react')
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  const { act, createElement: h, useState } = React
  const { createRoot } = await import('react-dom/client')
  const { createApiClient } = await import('../src/lib/api-client.js')
  const { configureTeamPath } = await import('../src/lib/team-path.js')
  const { tenantHostKeys } = await import('../src/facades/team/keys.js')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
  const { SessionQueryClientProvider } = await import('../src/providers/session-query-client.js')
  const { EntryStageProvider } = await import('../src/providers/EntryStageProvider.js')
  const { ThemeProvider } = await import('../src/providers/ThemeProvider.js')
  const { TenantHostGate } = await import('../src/layouts/tenant/TenantHostGate.js')

  configureTeamPath('/design', `https://${HOSTNAME}`)

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  })
  queryClient.setQueryData(tenantHostKeys.resolve(HOSTNAME), {
    kind: 'organisation',
    organisation: { id: 'local-org-1', name: 'Acme', iconUrl: null, theme: null },
    signInOrigin: 'https://app.nessie.example',
    nativeShellOrigin: null,
  })
  queryClient.setQueryData(tenantHostKeys.team(HOSTNAME, 'design'), {
    team: {
      externalOrgId: TARGET_ORG_ID,
      externalTeamId: TARGET_TEAM_ID,
    },
  })

  // Unexpired JWT-shaped bearer so accessTokenTiming(token) !== 'expired'.
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')
  const token = `eyJhbGciOiJub25lIn0.${payload}.sig`
  const apiClient = createApiClient(token)

  let setMeExternal: ((next: MeResponse) => void) | null = null
  const switchCalls: SwitchUoaTeamInput[] = []

  const Harness = () => {
    const [me, setMe] = useState<MeResponse>(() => makeMe(OTHER_TEAM_ID))
    setMeExternal = setMe
    const session = {
      me,
      token,
      sessionState: 'authenticated' as const,
      sessionMode: 'persistent' as const,
      startupSettled: true,
      signedOutReason: null,
      bootstrapState: null,
      admission: { reportRefusal: () => Promise.resolve(false) },
      readCurrentAccountSlot: () => 'slot-1',
      readCurrentUserId: () => me.user.id,
      readCurrentToken: () => token,
      readCurrentSessionScope: () => 'scope-1',
      refreshAccessToken: async () => token,
      switchUoaTeam: async (input: SwitchUoaTeamInput) => {
        switchCalls.push(input)
        return options.switchImpl(input)
      },
    }
    return h(
      QueryClientProvider,
      { client: queryClient },
      h(
        SessionQueryClientProvider,
        { value: queryClient },
        h(
          ApiClientProvider,
          { client: apiClient },
          h(
            AuthSessionContext.Provider,
            { value: session as never },
            h(
              EntryStageProvider,
              null,
              h(
                ThemeProvider,
                { teamAppearance: false },
                h(
                  TenantHostGate,
                  null,
                  h('main', { 'data-testid': 'app-content' }, 'Design workspace'),
                ),
              ),
            ),
          ),
        ),
      ),
    )
  }

  const root = createRoot(dom.window.document.getElementById('root')!)
  await act(async () => {
    root.render(h(Harness))
  })

  return {
    dom,
    errors,
    switchCalls,
    setMe: (next: MeResponse) => act(async () => { setMeExternal?.(next) }),
    setFocusAndVisibility: async (next: { focused?: boolean; visibility?: DocumentVisibilityState }) => {
      if (next.visibility !== undefined) visibility = next.visibility
      if (next.focused !== undefined) focused = next.focused
      await act(async () => {
        if (next.visibility !== undefined) {
          dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'))
        }
        if (next.focused === true) {
          dom.window.dispatchEvent(new dom.window.Event('focus'))
        } else if (next.focused === false) {
          dom.window.dispatchEvent(new dom.window.Event('blur'))
        }
      })
    },
    advance: async (ms: number) => {
      const until = now + ms
      for (;;) {
        const due = timers.filter((timer) => timer.at <= until).sort((left, right) => left.at - right.at)[0]
        if (!due) break
        timers = timers.filter((timer) => timer !== due)
        now = due.at
        await act(async () => due.callback())
      }
      now = until
    },
    text: () => dom.window.document.body.textContent ?? '',
    appMounted: () => dom.window.document.querySelector('[data-testid="app-content"]') !== null,
    close: async () => {
      await act(async () => root.unmount())
      queryClient.clear()
      configureTeamPath('', `https://${HOSTNAME}`)
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
      dom.window.close()
    },
  }
}

test('deferred team switch in a hidden tab does not expire after 12s and completes cleanly on focus', async () => {
  let resolveSwitch: ((value: SessionPayload) => void) | null = null
  const gate = await mountGate({
    initialVisibility: 'hidden',
    initialFocused: false,
    switchImpl: () => new Promise<SessionPayload>((resolve) => { resolveSwitch = resolve }),
  })
  try {
    assert.equal(gate.switchCalls.length, 0, 'hidden tab defers switchUoaTeam')
    assert.equal(gate.appMounted(), false, 'wrong team content must never mount underneath')

    await gate.advance(15_000)
    assert.equal(gate.switchCalls.length, 0, 'still deferred while hidden')
    assert.doesNotMatch(gate.text(), /Your access could not be checked right now/,
      'deferred hidden tab must not show HostResolutionUnavailable after 12s')
    assert.equal(gate.appMounted(), false, 'wrong team content stays unmounted')

    // Becoming visible without focus still defers the switch and must not expire.
    await gate.setFocusAndVisibility({ visibility: 'visible' })
    await gate.advance(15_000)
    assert.equal(gate.switchCalls.length, 0, 'visible-but-unfocused tab keeps deferring switchUoaTeam')
    assert.doesNotMatch(gate.text(), /Your access could not be checked right now/)
    assert.equal(gate.appMounted(), false)

    // Focus arrives: switch starts and transitions cleanly into the app.
    await gate.setFocusAndVisibility({ focused: true })
    assert.deepEqual(gate.switchCalls, [{ organizationId: TARGET_ORG_ID, teamId: TARGET_TEAM_ID }])
    assert.doesNotMatch(gate.text(), /Your access could not be checked right now/)
    assert.equal(gate.appMounted(), false, 'still held until switch completes')

    resolveSwitch?.({} as SessionPayload)
    await gate.setMe(makeMe(TARGET_TEAM_ID))
    assert.equal(gate.appMounted(), true, 'app mounts once session agrees with address')
    assert.doesNotMatch(gate.text(), /Your access could not be checked right now/)
  } finally {
    await gate.close()
  }
})

test('deferred team switch in a visible unfocused tab does not expire after 12s and recovers on focus', async () => {
  let resolveSwitch: ((value: SessionPayload) => void) | null = null
  const gate = await mountGate({
    initialVisibility: 'visible',
    initialFocused: false,
    switchImpl: () => new Promise<SessionPayload>((resolve) => { resolveSwitch = resolve }),
  })
  try {
    assert.equal(gate.switchCalls.length, 0)
    await gate.advance(15_000)
    assert.doesNotMatch(gate.text(), /Your access could not be checked right now/)
    assert.equal(gate.appMounted(), false)

    await gate.setFocusAndVisibility({ focused: true })
    assert.equal(gate.switchCalls.length, 1)
    resolveSwitch?.({} as SessionPayload)
    await gate.setMe(makeMe(TARGET_TEAM_ID))
    assert.equal(gate.appMounted(), true)
  } finally {
    await gate.close()
  }
})

test('a genuinely hung switch while visible and focused still expires after 12s and clears on fresh focus', async () => {
  const gate = await mountGate({
    initialVisibility: 'visible',
    initialFocused: true,
    switchImpl: () => new Promise<SessionPayload>(() => undefined),
  })
  try {
    assert.equal(gate.switchCalls.length, 1, 'focused visible tab starts switchUoaTeam immediately')
    await gate.advance(11_999)
    assert.doesNotMatch(gate.text(), /Your access could not be checked right now/)

    await gate.advance(1)
    assert.match(gate.text(), /Your access could not be checked right now/,
      'hung switch while visible and focused expires at 12,000ms')
    assert.equal(gate.appMounted(), false)

    // Regaining focus clears waitExpired and gives a fresh 12-second window.
    await gate.setFocusAndVisibility({ focused: false })
    await gate.setFocusAndVisibility({ focused: true })
    assert.doesNotMatch(gate.text(), /Your access could not be checked right now/,
      'regaining focus clears expired error immediately')
    assert.equal(gate.switchCalls.length, 2, 'regaining focus retries the switch')

    await gate.advance(11_999)
    assert.doesNotMatch(gate.text(), /Your access could not be checked right now/)
    await gate.advance(1)
    assert.match(gate.text(), /Your access could not be checked right now/,
      'a second genuinely hung switch expires again after a fresh 12s window')
  } finally {
    await gate.close()
  }
})
