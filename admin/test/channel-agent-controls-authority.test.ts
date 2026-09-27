import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { ChannelRecordSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { AgentRecord } from '../src/lib/api-client'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import { DetailsAgents } from '../src/components/features/channels/details/DetailsAgents'
import { AuthSessionProvider } from '../src/providers/AuthSessionProvider'
import { initializeTestLocalization, catalogText } from './support/localization-assertions.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// `AuthSessionProvider` reads a stored token on its first render; the avatar
// components below need its context, so the section cannot be rendered
// without one. A bare in-memory shim is enough — nothing here reads a session.
//
// Installed only when nothing else has: the admin suite runs with
// `--experimental-test-isolation=none`, so every test file shares one global,
// and `ambient-refresh-gate.test.ts` installs a stub whose reads and writes it
// makes throw on demand. Clobbering that one made three of its cases pass
// silently against the wrong object.
if (!('localStorage' in globalThis)) {
  const store = new Map<string, string>()
  ;(globalThis as { localStorage?: unknown }).localStorage = {
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() { return store.size },
    removeItem: (key: string) => { store.delete(key) },
    setItem: (key: string, value: string) => { store.set(key, value) },
  }
}

const VIEWER = '11111111-1111-4111-8111-111111111111'
const REASON_KEY = 'overhaul.agentManagePermission'

const agent = (id: string, name: string): AgentRecord =>
  ({
    id,
    name,
    role: 'assistant',
    status: 'idle',
    systemManaged: false,
    visibility: 'team',
  } as unknown as AgentRecord)

const stubClient = {
  delete: async () => ({ ok: true }),
  get: async () => null,
  patch: async () => ({ ok: true }),
  post: async () => ({ ok: true }),
  put: async () => ({ ok: true }),
} as unknown as ApiClient

const BOUND = agent('22222222-2222-4222-8222-222222222222', 'Bound agent')
const AVAILABLE = agent('33333333-3333-4333-8333-333333333333', 'Available agent')

const room = (flags: { viewerCanManageAgents: boolean; viewerIsMember: boolean }) =>
  ChannelRecordSchema.parse({
    createdAt: '2026-09-21T10:00:00.000Z',
    defaultThreadId: '66666666-6666-4666-8666-666666666666',
    id: '55555555-5555-4555-8555-555555555555',
    label: 'sales',
    organizationId: '77777777-7777-4777-8777-777777777777',
    projectId: '88888888-8888-4888-8888-888888888888',
    projectName: 'Sales',
    teamId: '99999999-9999-4999-8999-999999999999',
    teamName: 'Revenue',
    type: 'standard',
    updatedAt: '2026-09-21T10:00:00.000Z',
    viewerCanManage: flags.viewerIsMember,
    viewerCanManageAgents: flags.viewerCanManageAgents,
    viewerIsMember: flags.viewerIsMember,
    visibility: 'public',
  })

const render = (flags: { viewerCanManageAgents?: boolean; viewerIsMember?: boolean } = {}): string =>
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
      createElement(
        AuthSessionProvider,
        null,
        createElement(
          ApiClientProvider,
          { client: stubClient },
          createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            createElement(DetailsAgents, {
              agents: [BOUND, AVAILABLE],
              boundAgents: [BOUND],
              channel: room({
                viewerCanManageAgents: flags.viewerCanManageAgents ?? false,
                viewerIsMember: flags.viewerIsMember ?? true,
              }),
              currentUserId: VIEWER,
              personalAssistantPresences: [],
            }),
          ),
        ),
      ),
    ),
  )

/** The attributes of the one button a test id names. */
const buttonAttributes = (html: string, testId: string): string =>
  new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`).exec(html)?.[0] ?? ''

await initializeTestLocalization()

test('an owner or admin gets working agent Add and Remove controls', () => {
  const html = render({ viewerCanManageAgents: true })
  assert.doesNotMatch(buttonAttributes(html, 'channel-agent-add'), /disabled=""/)
  assert.doesNotMatch(buttonAttributes(html, 'channel-agent-remove'), /disabled=""/)
  assert.doesNotMatch(html, new RegExp(REASON_KEY))
})

test('a member without that standing sees the agent controls disabled, and who can use them', async () => {
  // The exact shape of the reported defect: a member of the channel, whom the
  // binding routes still refuse. The controls stay on screen, disabled, rather
  // than pressed into a 403 or silently gone (plan R9).
  const html = render({ viewerCanManageAgents: false, viewerIsMember: true })
  const add = buttonAttributes(html, 'channel-agent-add')
  const remove = buttonAttributes(html, 'channel-agent-remove')
  assert.match(add, /disabled=""/)
  assert.match(remove, /disabled=""/)
  assert.match(add, new RegExp(`title="${catalogText('channels', REASON_KEY)}"`))
  assert.ok(html.includes(catalogText('channels', REASON_KEY)))

  // The rows themselves stay: seeing which agents are in a channel, and
  // copying one, are wider permissions than placing one.
  assert.match(html, /Bound agent/)
  assert.match(html, /Available agent/)
  assert.ok(html.includes(`title="${catalogText('channels', 'members.cloneAgent')}"`))
})

test('an admin outside the room keeps the agent controls: management is not participation', () => {
  const html = render({ viewerCanManageAgents: true, viewerIsMember: false })
  assert.doesNotMatch(buttonAttributes(html, 'channel-agent-add'), /disabled=""/)
})

test('the personal assistant offer is withheld from somebody who has not joined', async () => {
  // Its route resolves the channel through `getChannelIfMember`, and Details
  // opens on a public channel the reader has not joined.
  assert.ok(render({ viewerIsMember: true }).includes(catalogText('channels', 'assistantPresences.addMine')))
  assert.ok(!render({ viewerIsMember: false }).includes(catalogText('channels', 'assistantPresences.addMine')))
})
