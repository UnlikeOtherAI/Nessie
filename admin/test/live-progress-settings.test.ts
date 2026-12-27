import assert from 'node:assert/strict'
import test from 'node:test'

import type { LiveProgressRecord } from '@nessie/schemas'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { LiveProgressList } from '../src/pages/settings/notifications/LiveProgressSection.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.loadNamespaces(['settings', 'projects'])

const checklist: LiveProgressRecord = {
  id: '0b0f4c3e-3f0a-4c3b-9d64-0f3f0a4c3b91',
  agentName: 'Tabitha',
  ticketCount: 0,
  content: {
    state: 'working', parts: 'steps', title: 'Release 2.4', detail: 'Signing the installers', detailKey: null,
    done: 3, total: 8, fraction: 0.4, stepDone: null, stepTotal: null, stepUnit: null,
  },
  startedAt: '2026-12-26T10:00:00.000Z',
  changedAt: '2026-12-26T10:05:00.000Z',
  path: '/channels/c-1',
}
const tickets: LiveProgressRecord = { ...checklist, id: '0b0f4c3e-3f0a-4c3b-9d64-0f3f0a4c3b92', ticketCount: 4,
  content: { ...checklist.content!, parts: 'tickets', title: null, detail: null, done: 1, total: 4 } }
const oneTicket: LiveProgressRecord = { ...checklist, id: '0b0f4c3e-3f0a-4c3b-9d64-0f3f0a4c3b93', ticketCount: 1,
  content: { ...checklist.content!, state: 'waiting', title: 'Fix the login page', detail: 'Review',
    detailKey: 'review', done: 0, total: 0 } }
const unread: LiveProgressRecord = { ...checklist, id: '0b0f4c3e-3f0a-4c3b-9d64-0f3f0a4c3b94', content: null }

const render = async (language: string, records: readonly LiveProgressRecord[], pendingId: string | null = null) => {
  await i18n.changeLanguage(language)
  return renderToStaticMarkup(createElement(MemoryRouter, {},
    createElement(LiveProgressList, { onStop: () => undefined, pendingId, records })))
}

test('each piece of work says whose it is, how it stands and how far it is', async () => {
  const markup = await render('en-GB', [checklist, tickets, oneTicket, unread])
  assert.match(markup, />Release 2\.4</)
  assert.match(markup, /Tabitha · Working · Steps 3\/8 · Signing the installers/)
  // Several tickets have no name of their own.
  assert.match(markup, />4 tickets</)
  assert.match(markup, /Tabitha · Working · Tickets 1\/4/)
  // One with nothing to count says only where it is.
  assert.match(markup, /Tabitha · Waiting · Review/)
  // The worker has not read this one yet.
  assert.match(markup, />Checklist</)
  assert.match(markup, /Tabitha · Starting/)
  assert.match(markup, /href="[^"]*\/channels\/c-1"/)
})

test('a built-in board column is named in the person\'s language', async () => {
  assert.match(await render('cs', [oneTicket]), new RegExp(`Tabitha · Čeká · ${i18n.t(
    'projects:boardNames.column.review', { lng: 'cs' })}`))
})

test('every row has a Stop that names what it stops, and says when it is on its way', async () => {
  const markup = await render('en-GB', [checklist, oneTicket], oneTicket.id)
  assert.match(markup, /aria-label="Take “Release 2\.4” off your phone"/)
  // Inside the row's link it would open the work as well as stop it.
  assert.doesNotMatch(markup, /<a [^>]*>(?:(?!<\/a>).)*<button/)
  assert.match(markup, /aria-label="Take “Fix the login page” off your phone"[^>]*disabled=""[^>]*>Stopping…</)
})

test('with nothing on the phone the list says so', async () => {
  assert.match(await render('en-GB', []), /Nothing is on your phone right now\./)
})
