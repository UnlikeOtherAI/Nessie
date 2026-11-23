import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AgentCardPresenter } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { WaitingOnYou } from '../src/components/features/channels/WaitingOnYou.js'
import { agentCardKeys } from '../src/facades/agent-cards/keys.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

test('jump targets the original message, answer opens the shared card, and switching scope drops that form', async t => {
  const dom = new JSDOM('<html data-theme="midnight"><main></main></html>', { url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { value: React, configurable: true })
  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false,
    staleTime: Infinity, gcTime: Infinity } } })
  t.after(async () => {
    await act(() => root.unmount())
    cache.clear()
    if (previousReact) Object.defineProperty(globalThis, 'React', previousReact)
    else Reflect.deleteProperty(globalThis, 'React')
    restore()
    dom.window.close()
  })
  const threadId = randomUUID()
  const pointer = { cardId: randomUUID(), messageId: randomUUID(), rootMessageId: randomUUID() }
  const presenter: AgentCardPresenter = {
    ...pointer, action: 'respond', actions: [{ key: 'accept', label: 'Accept', style: 'primary', submits: true }],
    agentId: randomUUID(), agentName: 'Agent', blocks: [], browserLogin: null, chatAnswer: null, expiresAt: null,
    resolution: null, service: null, status: 'open', threadId, title: 'Confirm the results', waitingFor: [],
  }
  const waiting = agentCardKeys.waiting(threadId, 'room-one', undefined, 'person', 'team')
  cache.setQueryData(waiting, { card: pointer })
  cache.setQueryData(agentCardKeys.card(pointer.cardId), presenter)
  const api = { get: async () => ({ card: null }) } as unknown as ApiClient
  const session = { me: { user: { id: 'person' }, context: { teamId: 'team' } } } as unknown as AuthSessionContextValue
  const jumps: unknown[] = []
  const render = (channelId: string) => act(async () => root.render(
    <QueryClientProvider client={cache}><ApiClientProvider client={api}><MemoryRouter>
      <AuthSessionContext.Provider value={session}>
        <WaitingOnYou channelId={channelId} threadId={threadId} onJump={card => jumps.push(card)} />
      </AuthSessionContext.Provider>
    </MemoryRouter></ApiClientProvider></QueryClientProvider>,
  ))
  await render('room-one')
  const [answer, jump] = host.querySelectorAll('button')
  assert.ok(answer && jump)
  await act(() => jump.click())
  assert.deepEqual(jumps, [pointer])
  await act(() => answer.click())
  assert.ok(host.querySelector('[data-testid="agent-card-action-accept"]'))
  assert.equal(host.querySelector('[data-testid="agent-card"]')?.getAttribute('data-theme'), 'daylight')
  // The old thread id can still be present on the first render of a channel switch.
  await render('room-two')
  assert.equal(host.querySelector('section'), null)
  await render('room-one')
  assert.equal(host.querySelector('[aria-expanded]')?.getAttribute('aria-expanded'), 'false')
  // Refetch after a peer's card.updated event returns the authoritative empty selection.
  await act(async () => {
    await cache.invalidateQueries({ queryKey: agentCardKeys.waitingIn(threadId) })
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  assert.equal(host.querySelector('section'), null)
})
