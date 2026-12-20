import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { MeResponse } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { organizationKeys } from '../src/facades/organization/keys.js'
import { TopBarSearch } from '../src/layouts/admin-shell/TopBarSearch.js'
import { LocalBackProvider } from '../src/navigation/LocalBackContext.js'
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from '../src/providers/auth-session-context.js'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

const renderPlaceholder = async (
  t: test.TestContext,
  input: { me: MeResponse | null; organizationName?: string },
): Promise<string | null> => {
  const dom = new JSDOM('<!doctype html><html><body><main></main></body></html>', {
    url: 'https://unlikeotherai.nessie.works/fullsend/channels',
  })
  const restore = installLoginRecoveryDom(dom)
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { value: React, configurable: true })

  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const cache = new QueryClient({
    defaultOptions: { queries: { gcTime: 0, retry: false, staleTime: Infinity } },
  })
  if (input.organizationName !== undefined) {
    cache.setQueryData(organizationKeys.current, { name: input.organizationName })
  }

  t.after(async () => {
    await act(() => root.unmount())
    cache.clear()
    if (previousReact) Object.defineProperty(globalThis, 'React', previousReact)
    else Reflect.deleteProperty(globalThis, 'React')
    restore()
    dom.window.close()
  })

  const api = {
    get: async () => (input.organizationName !== undefined ? { name: input.organizationName } : {}),
  } as unknown as ApiClient
  const session = {
    me: input.me,
    sessionState: input.me ? 'authenticated' : 'unauthenticated',
    startupSettled: true,
  } as unknown as AuthSessionContextValue

  await act(async () => {
    root.render(
      <QueryClientProvider client={cache}>
        <AuthSessionContext.Provider value={session}>
          <ApiClientProvider client={api}>
            <MemoryRouter initialEntries={['/channels']}>
              <LocalBackProvider>
                <TopBarSearch />
              </LocalBackProvider>
            </MemoryRouter>
          </ApiClientProvider>
        </AuthSessionContext.Provider>
      </QueryClientProvider>,
    )
  })

  const field = host.querySelector<HTMLInputElement>('.admin-topbar-search-input')
  assert.ok(field, 'top-bar search input is rendered')
  return field.getAttribute('placeholder')
}

const uoaSession = (uoaTeams: NonNullable<MeResponse['uoaTeams']>): MeResponse => ({
  auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
  context: {
    bootstrapMode: false,
    organizationId: 'org-unlikeotherai',
    projectId: 'proj-default',
    teamId: 'team-fullsend',
  },
  memberships: [],
  session: { issuedAt: '2026-12-20T00:00:00.000Z', sessionId: 'sess-1' },
  uoaTeams,
  user: {
    displayName: 'Ondrej',
    email: 'user-4@example.invalid',
    id: 'user-1',
    roleIds: ['owner'],
    superAdmin: false,
  },
} as unknown as MeResponse)

test('top-bar search placeholder shows the selected UOA team name rather than the organisation name', async (t) => {
  const placeholder = await renderPlaceholder(t, {
    me: uoaSession([
      {
        active: false,
        label: 'Core',
        orgName: 'UnlikeOtherAI',
        organizationId: 'uoa-org-1',
        teamId: 'uoa-team-core',
      },
      {
        active: true,
        label: 'FullSend',
        orgName: 'UnlikeOtherAI',
        organizationId: 'uoa-org-1',
        teamId: 'uoa-team-fullsend',
      },
    ]),
    organizationName: 'UnlikeOtherAI',
  })

  assert.equal(placeholder, 'Search FullSend')
})

test('top-bar search placeholder shows the selected local team name rather than the organisation name', async (t) => {
  const localMe = {
    ...uoaSession([]),
    auth: { providerId: 'local-bootstrap', providerType: 'local-bootstrap', autoRedirectToSso: false },
    memberships: [{
      organizationId: 'org-unlikeotherai',
      organizationName: 'UnlikeOtherAI',
      projects: [{
        projectId: 'proj-default',
        projectName: 'Default',
        teams: [{ teamId: 'team-fullsend', teamName: 'FullSend' }],
      }],
      role: 'owner',
    }],
  } as unknown as MeResponse

  const placeholder = await renderPlaceholder(t, {
    me: localMe,
    organizationName: 'UnlikeOtherAI',
  })

  assert.equal(placeholder, 'Search FullSend')
})

test('top-bar search placeholder falls back to the organisation name when no team name is available yet', async (t) => {
  const placeholder = await renderPlaceholder(t, {
    me: uoaSession([]),
    organizationName: 'UnlikeOtherAI',
  })

  assert.equal(placeholder, 'Search UnlikeOtherAI')
})

test('top-bar search placeholder falls back to generic Search when neither team nor organisation is loaded', async (t) => {
  const placeholder = await renderPlaceholder(t, {
    me: null,
  })

  assert.equal(placeholder, 'Search')
})
