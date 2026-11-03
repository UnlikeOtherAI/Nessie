import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { clientsServiceBrowserRefusal } from '../src/run/browser-cloud/act-approval-gate.js'
import { registerSession, releaseCdp } from '../src/run/browser-cloud/session-pool.js'

/*
 * A customer service's browser (docs/standards/clients-services.md → "The
 * service run"): on a `clients.service` run every case the cross-origin hook
 * would escalate to a person is a refusal instead, and the browser leaves its
 * service's origins only by refusal — the team session only, no navigation
 * elsewhere, a write to another origin refused, and a page found elsewhere
 * ending the request.
 */

const ORIGINS = ['https://booking.example.com', 'https://pay.example.com']
const RUN = { id: '66666666-6666-4666-8666-666666666666' }

/** A run with one live team browser, or none. */
const prismaWith = (sessionId: string | null) => ({
  cloudBrowserSession: {
    findMany: async () => sessionId ? [{ id: sessionId, browserId: 'browser-1', sessionKind: 'team', status: 'active',
      expiresAt: null, controlledByUserId: null,
      browser: { browserbaseSessionId: 'bb-1', connectionId: 'connection-1', authenticated: true, agentBrowser: null } }]
      : [],
  },
}) as unknown as PrismaClient

const refuse = (toolName: string, args: Record<string, unknown>, sessionId: string | null = null) =>
  clientsServiceBrowserRefusal(prismaWith(sessionId), { run: RUN } as never, { origins: ORIGINS, toolName, args })

test('a service run opens only the team session, and only on its origins', async () => {
  assert.equal(await refuse('browser_open', { url: 'https://booking.example.com/tables', session: 'team' }), null)
  for (const session of [undefined, 'personal', 'private']) {
    const refused = await refuse('browser_open', { url: 'https://booking.example.com/', session })
    assert.match(refused?.message ?? '', /session "team"/, String(session))
    assert.equal(refused?.offOrigin, false)
  }
  const elsewhere = await refuse('browser_open', { url: 'https://evil.example.net/', session: 'team' })
  assert.match(elsewhere?.message ?? '', /cannot go to another site/)
  assert.equal(elsewhere?.offOrigin, false, 'a refused attempt does not end the request')
  assert.match((await refuse('browser_open', { url: 'http://booking.example.com/', session: 'team' }))?.message ?? '',
    /cannot go to another site/, 'plain http is another origin')
})

test('navigating to another origin is refused, by act, by control and by a new tab', async () => {
  assert.match((await refuse('browser_act', { action: 'navigate', url: 'https://evil.example.net/' }))?.message ?? '',
    /cannot go to another site/)
  assert.match((await refuse('browser_control', { request: { version: 1, method: 'tab.goto', tabId: 'tab_aaaaaaaa',
    params: { url: 'https://booking.example.com.evil.net/' } } }))?.message ?? '', /cannot go to another site/,
  'a lookalike host is another origin')
  assert.match((await refuse('browser_control', { request: { version: 1, method: 'tabs.new',
    params: { url: 'https://evil.example.net/' } } }))?.message ?? '', /cannot go to another site/)
  assert.equal(await refuse('browser_act', { action: 'navigate', url: 'https://pay.example.com/checkout' }), null,
    'every named origin is open to it')
  assert.match((await refuse('browser_act', { action: 'click', nodeId: 3, session: 'personal' }))?.message ?? '',
    /session "team"/)
})

test('a page found on another origin ends the request; a write across named origins is refused, not escalated',
  async () => {
    const offSite = 'session-off-site'
    registerSession(offSite, 'ws://127.0.0.1:9/devtools', {
      authenticatedOrigins: new Set(['https://booking.example.com']), touchedAuthenticated: true,
      currentUrl: 'https://evil.example.net',
    })
    try {
      const redirected = await refuse('browser_observe', {}, offSite)
      assert.equal(redirected?.offOrigin, true)
      assert.match(redirected?.message ?? '', /left the sites this service may use/)
    } finally {
      releaseCdp(offSite)
    }

    const crossing = 'session-crossing'
    registerSession(crossing, 'ws://127.0.0.1:9/devtools', {
      authenticatedOrigins: new Set(['https://booking.example.com']), touchedAuthenticated: true,
      currentUrl: 'https://pay.example.com',
    })
    try {
      const write = await refuse('browser_act', { action: 'type', nodeId: 4, text: '4 osoby, sobota 19:00' }, crossing)
      assert.equal(write?.offOrigin, false)
      assert.match(write?.message ?? '', /is not one of them/, 'the gate\'s own reason, as a refusal')
      assert.equal(await refuse('browser_act', { action: 'scroll', deltaY: 300 }, crossing), null, 'reads stay free')
      assert.equal(await refuse('browser_observe', {}, crossing), null)
    } finally {
      releaseCdp(crossing)
    }

    assert.equal(await refuse('browser_act', { action: 'click', nodeId: 1 }), null,
      'no live browser: dispatch refuses the call itself')
  })
