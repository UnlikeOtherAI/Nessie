import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { ClientsCommentAgent, CommsEndpoint } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { customerCommsKeys } from '../src/facades/comms/keys'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { ChannelCommentAgentSection } from '../src/pages/comms/ChannelCommentAgentSection'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// A Facebook or Instagram channel's comment agent on its page
// (docs/plans/2026-09-28-comms/event-triggers.md §8): nobody yet and the
// chooser that adds one, an agent answering in either mode with Open trigger
// and Stop — kept in the chooser until it is stopped — stopped by a person or
// by its health with Turn back on, and a connection without the comment
// permissions offering the reconnect instead of the chooser.

await initializeLocalization()

const ENDPOINT = '71000000-0000-4000-8000-000000000001'
const JUNO = '71000000-0000-4000-8000-000000000003'
const MIRA = '71000000-0000-4000-8000-000000000004'
const TRIGGER = '71000000-0000-4000-8000-000000000005'
const MANAGER = '71000000-0000-4000-8000-000000000006'

const juno = (overrides: Partial<ClientsCommentAgent> = {}): ClientsCommentAgent => ({
  triggerId: TRIGGER, agentId: JUNO, name: 'Juno', visibility: 'team', mode: 'suggest', instructions: null,
  state: 'live', healthReason: null, healthDetail: null, installedBy: { userId: MANAGER, authorized: true },
  triggerPath: `/admin/automations/triggers/${TRIGGER}`, ...overrides,
})

const render = (agent: ClientsCommentAgent | null, options: {
  commentsAllowed?: boolean
  canReconnect?: boolean
  candidates?: Array<{ agentId: string; name: string; visibility: 'team' }>
} = {}) => {
  const client = new QueryClient()
  client.setQueryData(customerCommsKeys.endpointCommentAgent(ENDPOINT), { agent })
  client.setQueryData(customerCommsKeys.endpointCommentAgentCandidates(ENDPOINT), {
    agents: options.candidates ?? [{ agentId: MIRA, name: 'Mira', visibility: 'team' }],
  })
  const endpoint = {
    id: ENDPOINT, label: 'Harbour Books', provider: 'facebook', commentsAllowed: options.commentsAllowed ?? true,
  } as CommsEndpoint
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ApiClientProvider client={{} as ApiClient}>
        <MemoryRouter>
          <ChannelCommentAgentSection
            canReconnect={options.canReconnect ?? true}
            endpoint={endpoint}
            onReconnect={() => undefined}
            reconnecting={false}
          />
        </MemoryRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
}

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '\'').replace(/&quot;/g, '"')
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ')

test('nobody answers the comments yet: the chooser alone, suggesting by default', async () => {
  await i18n.changeLanguage('en-GB')
  const markup = render(null)
  const words = text(markup)
  assert.match(words, /Public comments/)
  assert.match(words, /One agent answers new public comments on this channel's posts\./)
  assert.match(words, /No agent answers public comments here yet\./)
  assert.match(markup, /data-testid="choose-comment-agent"/)
  assert.match(markup, new RegExp(`<option value="${MIRA}">Mira — Shared</option>`))
  assert.match(markup, /<option value="suggest" selected="">Suggests public replies for approval<\/option>/)
  assert.match(words, /A person approves every public reply and hide on its card in the post's thread\./)
  assert.match(words, /Shown to the agent every time someone comments\./)
  assert.doesNotMatch(markup, /<select[^>]*disabled/, 'nothing is fixed while nobody answers')
  assert.doesNotMatch(markup, /comment-agent-needs-permissions/)
})

test('an agent suggesting replies: its mode in words, answering, Open trigger and Stop; the chooser keeps it', async () => {
  await i18n.changeLanguage('en-GB')
  const markup = render(juno())
  const words = text(markup)
  assert.match(markup, /data-testid="comment-agent"/)
  assert.match(words, /Suggests public replies for approval · Drafts a reply to every new comment\./)
  assert.match(words, /Answering/)
  assert.match(markup, new RegExp(`href="/admin/automations/triggers/${TRIGGER}"[^>]*>Open trigger<`))
  assert.match(markup, />Stop</)
  assert.doesNotMatch(markup, />Turn back on</)
  // Another agent is chosen once this one is stopped: the chooser offers Juno alone and says so.
  assert.match(markup, /<select[^>]*disabled=""[^>]*>/)
  assert.match(markup, new RegExp(`<option value="${JUNO}" selected="">Juno — Shared</option>`))
  assert.doesNotMatch(markup, new RegExp(`value="${MIRA}"`))
  assert.match(words, /To choose another agent, stop Juno first\./)
  assert.match(markup, />Save</, 'its mode and instructions still change')
})

test('an agent replying on its own reads as such', async () => {
  await i18n.changeLanguage('en-GB')
  const words = text(render(juno({ mode: 'automatic', instructions: { general: 'Odpovídej česky 🙂' } })))
  assert.match(words, new RegExp('Replies publicly on its own · Replies to and hides comments on its own '
    + 'while the person who chose it still manages this channel\\.'))
  assert.match(words, /Odpovídej česky 🙂/, 'the instructions it holds start the chooser')
})

test('stopped by a person, and stopped by its health: each says so, offers Turn back on, and frees the chooser', async () => {
  await i18n.changeLanguage('en-GB')
  const paused = render(juno({ state: 'paused' }))
  assert.match(text(paused), /Stopped by a person/)
  assert.match(paused, />Turn back on</)
  assert.doesNotMatch(paused, />Stop</)
  assert.doesNotMatch(paused, /<select[^>]*disabled/)
  assert.match(paused, new RegExp(`<option value="${MIRA}">Mira — Shared</option>`), 'another may be chosen now')
  const stopped = render(juno({ state: 'stopped', healthReason: 'internal_event_authority_lost', healthDetail: 'The person …' }))
  assert.match(text(stopped), /Stopped: The person who set this up no longer manages what it listens to\./)
  assert.match(stopped, />Turn back on</)
})

test('an answering agent whose installer lost the channel warns before its next comment stops it', async () => {
  await i18n.changeLanguage('en-GB')
  const words = text(render(juno({ installedBy: { userId: MANAGER, authorized: false } })))
  assert.match(words, /the person who chose it no longer manages this channel, so it stops at the next comment/)
})

test('a connection without the comment permissions offers the reconnect instead of the chooser', async () => {
  await i18n.changeLanguage('en-GB')
  const none = render(null, { commentsAllowed: false })
  assert.match(none, /data-testid="comment-agent-needs-permissions"/)
  assert.match(text(none), /Answering comments needs permissions this channel was connected without\./)
  assert.match(none, />Reconnect to allow comments</)
  assert.doesNotMatch(none, /choose-comment-agent/)
  // An agent put there before is still shown, and still stops.
  const kept = render(juno(), { commentsAllowed: false })
  assert.match(kept, />Stop</)
  assert.doesNotMatch(kept, /choose-comment-agent/)
  // With the page's own notice already offering it, the reconnect is not offered twice.
  assert.doesNotMatch(render(null, { commentsAllowed: false, canReconnect: false }), />Reconnect to allow comments</)
})

test('the section reads in the viewer\'s language', async () => {
  await i18n.changeLanguage('cs')
  const czech = text(render(juno({ mode: 'automatic' })))
  assert.match(czech, /Veřejné komentáře/)
  assert.match(czech, /Odpovídá veřejně sám/)
  assert.match(czech, /Pokud chcete vybrat jiného agenta, nejdřív zastavte agenta Juno\./)
  await i18n.changeLanguage('de')
  assert.match(text(render(null, { commentsAllowed: false })), /Neu verbinden, um Kommentare zu erlauben/)
  await i18n.changeLanguage('en-GB')
})
