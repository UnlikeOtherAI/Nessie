import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import { parseTeamId, parseUserId, type MeResponse } from '@nessie/schemas'
import { ID, makeMe } from '../e2e/live-entitlements/data'
import { createApiClient } from '../src/lib/api-client'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { FocusModeProvider } from '../src/providers/FocusModeProvider'
import { IncomingCallProvider } from '../src/providers/IncomingCallProvider'
import { deferred, foundationsClient, foundationsDom, settle } from './support/admin-foundations-dom'

const call = {
  id: '20000000-0000-4000-8000-000000000001', channelId: ID, channelName: 'Private team channel',
  startedById: '30000000-0000-4000-8000-000000000001', startedByDisplayName: 'Incoming caller',
  meetingUri: 'https://meeting.example/private-room', status: 'ringing', revision: 1,
  invites: [{ userId: ID, state: 'ringing' }], ringExpiresAt: '2099-01-01T00:00:00Z',
}
const identity = { apiOrigin: 'https://app.example', userId: ID, organizationId: ID, teamId: ID }

for (const action of ['Accept', 'Decline']) {
  for (const boundary of ['team', 'account', 'logout', 'none']) {
    for (const outcome of ['success', 'failure']) {
      test(`${action} ${outcome} cannot restore its dialog after ${boundary} changes`, async t => {
        void createRoot
        const view = foundationsDom()
        const queryClient = foundationsClient()
        const response = deferred<Response>()
        const actions: string[] = []
        let lookups = 0
        t.mock.method(globalThis, 'fetch', async (path: string, init?: RequestInit) => {
          if (init?.method === 'POST') { actions.push(path); return response.promise }
          assert.equal(path, `/api/channels/${ID}/call`)
          lookups += 1
          return new Response(JSON.stringify({ data: call }))
        })
        let me: MeResponse | null = makeMe()
        let client = createApiClient('old-account')
        const render = () => view.root.render(h(StrictMode, null,
          h(MemoryRouter, { initialEntries: [`/channels/${ID}?incomingCall=${call.id}`] },
            h(QueryClientProvider, { client: queryClient },
              h(AuthSessionContext.Provider, { value: { me, token: null,
                applyMeResponse: async () => undefined } as unknown as AuthSessionContextValue },
              h(ApiClientProvider, { client }, h(FocusModeProvider, null, h(IncomingCallProvider))))))))
        try {
          activateTeamContent(identity)
          client = createApiClient('old-account')
          await act(async () => { render(); await settle() })
          await act(async () => { await settle() })
          const controls = [...view.dom.window.document.querySelectorAll<HTMLButtonElement | HTMLAnchorElement>('button, a')]
          const control = controls.find(element => element.textContent?.trim() === action)
          assert.ok(control, 'the real incoming-call dialog exposes the action')
          // Suppress only jsdom navigation; the real anchor's React handler still runs.
          control.addEventListener('click', event => event.preventDefault())
          await act(async () => { control.click(); await settle() })
          assert.deepEqual(actions, [`/api/calls/${call.id}/${action.toLowerCase()}`])
          await act(async () => {
            if (boundary === 'logout') { retireTeamContent(); me = null }
            else if (boundary === 'team') {
              const teamId = parseTeamId('40000000-0000-4000-8000-000000000001')
              activateTeamContent({ ...identity, teamId })
              me = { ...me!, context: { ...me!.context, teamId } }
            } else if (boundary === 'account') {
              const userId = parseUserId('50000000-0000-4000-8000-000000000001')
              activateTeamContent({ ...identity, userId })
              me = { ...me!, user: { ...me!.user, id: userId } }
            }
            client = createApiClient('replacement-account')
            render(); await settle()
          })
          await act(async () => {
            if (outcome === 'success') response.resolve(new Response(JSON.stringify({ data: call })))
            else response.reject(new TypeError('Network failed'))
            await settle()
          })
          assert.equal(lookups, 1, 'a consumed notification is not replayed for a replacement account or team')
          const dialog = view.dom.window.document.querySelector('[role="dialog"]')
          if (boundary === 'none' && (outcome === 'failure' || action === 'Accept')) {
            assert.ok(dialog)
            if (outcome === 'failure') assert.match(dialog.textContent ?? '', /Couldn’t accept call/)
            else assert.doesNotMatch(dialog.textContent ?? '', /Couldn’t accept call/)
          } else {
            assert.equal(dialog, null)
            assert.doesNotMatch(view.dom.window.document.body.innerHTML,
              /Incoming caller|Private team channel|private-room/)
          }
        } finally { await view.close(); queryClient.clear(); retireTeamContent() }
      })
    }
  }
}
