import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { CollabLocation } from '@nessie/schemas'

import { PresenceStrip, hasPresenceToShow } from '../src/components/shared/presence/PresenceStrip'
import type { Participant } from '../src/components/shared/presence/useCollaborationPresence'
import { AuthSessionContext } from '../src/providers/auth-session-context'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

// The strip's states table (ui.md §7), rendered: nothing when alone, one
// tile per participant newest first, a muted idle tile, five tiles then
// `+N`, two tabs as one tile, and the one line when the lane is down. The
// hover card and the gutter bars need a DOM and are proven by the headless
// `test:e2e:collab-presence` journey.

const PAGE = '11111111-1111-4111-8111-111111111111'
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const participant = (name: string, index: number, extra: Partial<Participant> = {}): Participant => {
  const id = `${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`
  const location: CollabLocation = { surface: 'document', resourceId: PAGE, mode: 'viewing', anchor: null }
  return {
    key: `user:${id}`, ref: { type: 'user', id }, name, color: '#2563eb', isAgent: false,
    actingForName: null, idle: false, location, clients: [{ clientId: `c${index}`, location, seenAt: index }],
    ...extra,
  }
}

const render = (participants: Participant[], status: 'connecting' | 'live' | 'paused' = 'live') =>
  renderToStaticMarkup(h(QueryClientProvider, { client },
    h(AuthSessionContext.Provider, { value: { me: null, token: null } as never },
      h(PresenceStrip, { presence: { goTo: () => undefined, participants, status } }))))

const tiles = (markup: string) => [...markup.matchAll(/aria-label="([^"]+)"[^>]*data-testid="collab-presence-tile"/g)]
  .map((match) => match[1])

test('alone, the strip draws nothing; with the lane down and nobody seen, the one line', () => {
  assert.equal(render([]), '')
  assert.equal(hasPresenceToShow({ participants: [], status: 'live' }), false)
  const paused = render([], 'paused')
  assert.match(paused, /data-testid="collab-presence-paused"/)
  assert.match(paused, /Live updates paused/)
  assert.equal(hasPresenceToShow({ participants: [], status: 'paused' }), true)
})

test('one other viewing the whole document is one tile that names them and where they are', () => {
  const markup = render([participant('Dana Rivera', 1)])
  assert.deepEqual(tiles(markup), ['Dana Rivera · viewing'])
  assert.match(markup, /title="Go to Dana Rivera"/)
  assert.match(markup, /aria-label="People and agents in this document"/)
  assert.doesNotMatch(markup, /collab-presence-more/)
})

test('three others keep their order, an agent is drawn as one, and an idle tile is muted', () => {
  const agentId = '99000000-0000-4000-8000-000000000001'
  const markup = render([
    participant('Sam Okafor', 2, { idle: true, location: { surface: 'document', resourceId: PAGE, mode: 'idle', anchor: null } }),
    participant('Forecast Assistant', 3, {
      key: `agent:${agentId}`, ref: { type: 'agent', id: agentId }, isAgent: true, actingForName: 'Dana Rivera',
      location: { surface: 'document', resourceId: PAGE, mode: 'writing', anchor: { kind: 'section', headingText: 'Forecast', ordinal: 0 } },
    }),
    participant('Dana Rivera', 1, {
      location: { surface: 'document', resourceId: PAGE, mode: 'editing', anchor: { kind: 'section', headingText: 'Pricing', ordinal: 0 } },
    }),
  ])
  assert.deepEqual(tiles(markup), ['Sam Okafor · idle', 'Forecast Assistant · writing in “Forecast”', 'Dana Rivera · editing “Pricing”'])
  assert.equal(markup.match(/data-idle="true"/g)?.length, 1)
  assert.match(markup, /box-shadow:0 0 0 2px #2563eb, 0 0 0 3px var\(--main\)/, 'ringed in the participant colour with a surface gap')
})

test('seven others are capped tiles and a +N chip (the server snapshot is the phone cap of three)', () => {
  const markup = render([1, 2, 3, 4, 5, 6, 7].map((index) => participant(`Person ${index}`, index)))
  assert.equal(tiles(markup).length, 3)
  assert.match(markup, /data-testid="collab-presence-more"[^>]*>\+4</)
  assert.match(markup, /aria-label="4 more"/)
})

test('the same person in two tabs is one tile', () => {
  const dana = participant('Dana Rivera', 1)
  const markup = render([{ ...dana, clients: [...dana.clients, { clientId: 'c9', location: dana.location, seenAt: 9 }] }])
  assert.equal(tiles(markup).length, 1)
})
