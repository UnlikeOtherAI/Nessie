import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import {
  CALENDAR_VISIBILITY_SETTING_KEY,
  FORM_OF_ADDRESS_SETTING_KEY,
  PERSON_COLOUR_SETTING_KEY,
  type CommsConnectionSummary,
  type MeResponse,
} from '@nessie/schemas'

import i18n from '../src/i18n/i18n.js'
import { commsKeys } from '../src/facades/connections/keys.js'
import { scopedSettingKeys } from '../src/facades/settings/keys.js'
import { TransientMenuProvider } from '../src/layouts/admin-shell/TransientMenuContext.js'
import { PhoneNavigationProvider } from '../src/layouts/admin-shell/PhoneNavigationProvider.js'
import { LocalBackProvider } from '../src/navigation/LocalBackContext.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import { LocalizationProvider } from '../src/providers/LocalizationProvider.js'
import { ShellStateProvider } from '../src/providers/ShellStateContext.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// The page imports its stylesheet, which Vite handles and node does not.
register('./support/asset-stub-hooks.mjs', import.meta.url)
const { FamilyMePage } = await import('../src/family/me/FamilyMePage.js')

/**
 * The Me page as a parent (a team admin), an ordinary member and a person with
 * nothing connected sees it, rendered whole from the reads it makes. Every
 * person sees their own picture, colour and form of address; the email and
 * calendar block shows for admins and members alike until the supervised
 * check hides it from a child.
 */

const connection = (overrides: Partial<CommsConnectionSummary>): CommsConnectionSummary => ({
  id: '11111111-1111-4111-8111-111111111111', provider: 'google', status: 'active', externalTenantId: 't',
  externalUserId: 'sarah@example.test', grantedScopes: [], initialSyncCompletedAt: null, lastSuccessfulSyncAt: null,
  resourceCount: 0, syncedResourceCount: 0, createdAt: '2026-11-17T00:00:00Z', updatedAt: '2026-11-17T00:00:00Z',
  ...overrides,
})

const meFor = (input: { roleIds: string[]; displayName: string }): MeResponse => ({
  user: { id: 'user-1', displayName: input.displayName, email: 'person@example.test', roleIds: input.roleIds,
    preferences: { language: 'en-GB' }, avatarAttachmentId: null, avatarUrl: null, superAdmin: false },
  auth: { providerId: 'local', providerType: 'local-bootstrap' },
  context: { organizationId: 'org-1', projectId: 'project-1', teamId: 'team-1', teamInterface: 'family' },
  memberships: [{ organizationId: 'org-1', organizationName: 'The Carters', projects: [{ projectId: 'project-1',
    projectName: 'Home', teams: [{ teamId: 'team-1', teamName: 'The Carters', interface: 'family' }] }] }],
} as unknown as MeResponse)

const render = (input: {
  me: MeResponse
  colour?: string
  formOfAddress?: string
  connections: CommsConnectionSummary[]
}): string => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const personKeys = [PERSON_COLOUR_SETTING_KEY, FORM_OF_ADDRESS_SETTING_KEY]
  const setting = (key: string, value: unknown) => ({ key, value, setAtScope: 'user', locked: false, lockedAtScope: null })
  queryClient.setQueryData(scopedSettingKeys.listForUser('user', null, personKeys, null), { settings: [
    setting(PERSON_COLOUR_SETTING_KEY, input.colour ?? null),
    setting(FORM_OF_ADDRESS_SETTING_KEY, input.formOfAddress ?? null),
  ] })
  queryClient.setQueryData(scopedSettingKeys.listForUser('user', null, [CALENDAR_VISIBILITY_SETTING_KEY], null),
    { settings: [setting(CALENDAR_VISIBILITY_SETTING_KEY, 'busy')] })
  queryClient.setQueryData(commsKeys.connections, { connections: input.connections })
  queryClient.setQueryData(commsKeys.providers, { providers: [
    { provider: 'google', available: true }, { provider: 'microsoft', available: true },
  ] })
  const empty = async () => ({})
  const api = { get: empty, patch: empty, put: empty, post: empty } as unknown as
    Parameters<typeof ApiClientProvider>[0]['client']
  const session = { me: input.me, token: 'token', sessionState: 'authenticated', startupSettled: true,
    applyMeResponse: async () => undefined, logout: async () => 'signed_out' } as unknown as AuthSessionContextValue
  return renderToStaticMarkup(h(MemoryRouter, { initialEntries: ['/family/me'] },
    h(QueryClientProvider, { client: queryClient },
      h(ApiClientProvider, { client: api },
        h(AuthSessionContext.Provider, { value: session },
          h(LocalizationProvider, null,
            h(LocalBackProvider, null,
              h(ShellStateProvider, { value: {
                onCreateAgent: () => {}, onCreateChannel: () => {}, onLogout: () => {}, onSelectAgent: () => {},
                openDrawer: () => {}, controls: { team: null, account: null },
                shellItems: { items: [], handlers: {} }, rootItemsEnabled: false, teamLabel: '',
              } },
              h(PhoneNavigationProvider, null,
                h(TransientMenuProvider, null, h(FamilyMePage)))))))))))
}

const text = (html: string) => new JSDOM(html).window.document

test('a parent sees their picture, colour, form of address, language, email and calendar, and Sign out', async () => {
  await initializeTestLocalization()
  await i18n.loadNamespaces(['family-me', 'family-shell'])
  const page = text(render({
    me: meFor({ roleIds: ['owner'], displayName: 'Sarah' }), colour: 'violet', formOfAddress: 'Mum',
    connections: [connection({}), connection({ id: '22222222-2222-4222-8222-222222222222', provider: 'microsoft',
      status: 'needs_reauthorization', externalUserId: 'sarah@outlook.test' })],
  }))
  assert.equal(page.querySelector('h1')?.textContent, 'Me')
  assert.equal(page.querySelector('.fme-identity-name')?.textContent, 'Sarah')
  assert.equal(page.querySelector('.fme-identity-picture')?.getAttribute('data-person-colour'), 'violet')
  assert.equal(page.querySelectorAll('.fme-picture-tile').length, 13, 'twelve portraits and Photo')
  const checked = [...page.querySelectorAll('[role="radio"][aria-checked="true"]')]
    .map((radio) => radio.getAttribute('aria-label') ?? radio.textContent)
  assert.ok(checked.includes('Violet'), `the chosen colour is checked: ${checked.join(', ')}`)
  assert.equal(page.querySelectorAll('.person-colour-swatch').length, 6)
  assert.equal((page.querySelector('.form-of-address-input') as HTMLInputElement | null)?.getAttribute('value'), 'Mum')
  assert.ok(checked.includes('English'), 'the language is English')
  const connections = page.querySelector('.fme-connections')
  assert.ok(connections, 'a parent sees their own email and calendar')
  assert.match(connections.textContent ?? '', /sarah@example\.test.*Google account, connected/u)
  assert.match(connections.textContent ?? '', /sarah@outlook\.test.*Needs you to sign in again.*Sign in again/u)
  assert.ok(connections.querySelector('[data-calendar-visibility="busy"]'), 'with what the family sees of the calendar')
  assert.equal(page.querySelector('.fme-switch'), null, 'no team switch for somebody in no work team')
  assert.match(page.querySelector('.fme-account-card')?.textContent ?? '', /Sign out/u)
  assert.doesNotMatch(page.body.textContent ?? '', /\bteam\b|\bagent/iu, 'family words only')
})

// The team switch for somebody who also has a work team needs the theme the
// app shell provides; `belongsToWorkTeam` is unit-tested and the switch itself
// is checked in the browser journey.
test('an ordinary member sees the same page, with their own values', async () => {
  await initializeTestLocalization()
  await i18n.loadNamespaces(['family-me', 'family-shell'])
  const page = text(render({
    me: meFor({ roleIds: ['member'], displayName: 'Tom' }), colour: 'orange', formOfAddress: 'Tommy',
    connections: [connection({ externalUserId: 'tom@example.test' })],
  }))
  assert.equal(page.querySelector('.fme-identity-name')?.textContent, 'Tom')
  assert.equal(page.querySelector('.fme-identity-picture')?.getAttribute('data-person-colour'), 'orange')
  assert.equal((page.querySelector('.form-of-address-input') as HTMLInputElement | null)?.getAttribute('value'), 'Tommy')
  assert.ok(page.querySelector('.fme-connections'), 'a member sees the block until the supervised check hides it from a child')
})

test('a person with nothing connected and nothing chosen is offered the way to connect', async () => {
  await initializeTestLocalization()
  await i18n.loadNamespaces(['family-me', 'family-shell'])
  const page = text(render({ me: meFor({ roleIds: ['member'], displayName: 'Gran' }), connections: [] }))
  assert.equal(page.querySelector('.fme-identity-picture')?.getAttribute('data-person-colour'), 'none')
  assert.equal(page.querySelectorAll('[role="radiogroup"] .person-colour-swatch[aria-checked="true"]').length, 0)
  assert.equal((page.querySelector('.form-of-address-input') as HTMLInputElement | null)?.getAttribute('value'), '')
  const connections = page.querySelector('.fme-connections')
  assert.match(connections?.textContent ?? '', /Nothing connected yet/u)
  const buttons = [...(connections?.querySelectorAll('.family-button') ?? [])].map((button) => button.textContent)
  assert.deepEqual(buttons, ['Connect Google', 'Connect Microsoft'])
})
