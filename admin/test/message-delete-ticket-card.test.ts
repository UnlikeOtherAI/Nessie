import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { TICKET_WORK_STARTED_METADATA_KEY, type TicketWorkStarted } from '@nessie/schemas'

import {
  canDeleteTicketWorkCard, messageDeleteConsequence,
} from '../src/components/features/channels/message-delete'

// When a person is offered Delete on an agent's ticket work card: in their own
// one-to-one DM with the agent, on the card as its writer stamps it
// (`ticket-work-card.ts`: `{ ticketWorkStarted: { schemaVersion, workId, taskId } }`
// on a top-level assistant message), never in a group DM or a channel, never
// on another agent message, and never on a read-only surface. The server
// decides (`softDeleteMessage`); the row only offers what it will admit.

const started: TicketWorkStarted = {
  schemaVersion: 1,
  workId: '11111111-1111-4111-8111-111111111111',
  taskId: '22222222-2222-4222-8222-222222222222',
}
const card = { role: 'assistant', rootMessageId: null, deletedAt: null,
  metadata: { [TICKET_WORK_STARTED_METADATA_KEY]: started } }
const ownDm = { type: 'dm', isGroupDm: false }

test('a ticket work card is deletable in the person\'s own agent DM', () => {
  assert.equal(canDeleteTicketWorkCard({ message: card, room: ownDm, readOnly: false }), true)
  assert.equal(canDeleteTicketWorkCard({ message: { ...card, rootMessageId: undefined }, room: { type: 'dm' },
    readOnly: false }), true)
})

test('nowhere else, and on nothing else', () => {
  const refused: Array<[string, Parameters<typeof canDeleteTicketWorkCard>[0]]> = [
    ['a group DM', { message: card, room: { type: 'dm', isGroupDm: true }, readOnly: false }],
    ['a channel', { message: card, room: { type: 'standard' }, readOnly: false }],
    ['no room yet', { message: card, room: null, readOnly: false }],
    ['a read-only surface', { message: card, room: ownDm, readOnly: true }],
    ['an ordinary agent message', { message: { ...card, metadata: {} }, room: ownDm, readOnly: false }],
    ['a card shape the writer never stamps', { message: { ...card,
      metadata: { [TICKET_WORK_STARTED_METADATA_KEY]: { ...started, schemaVersion: 2 } } }, room: ownDm,
    readOnly: false }],
    ['the card\'s news, a reply under it', { message: { ...card, rootMessageId: started.workId }, room: ownDm,
      readOnly: false }],
    ['the person\'s own words carrying the marker', { message: { ...card, role: 'user' }, room: ownDm,
      readOnly: false }],
    ['a card already deleted', { message: { ...card, deletedAt: '2026-12-17T10:00:00.000Z' }, room: ownDm,
      readOnly: false }],
  ]
  for (const [label, input] of refused) assert.equal(canDeleteTicketWorkCard(input), false, label)
})

test('the confirmation names what deleting the card does', () => {
  assert.equal(messageDeleteConsequence({ ticketWorkCard: true }), 'ticket_news')
  assert.equal(messageDeleteConsequence({ requiresConfirmation: true, ticketWorkCard: false }), 'announcement')
  assert.equal(messageDeleteConsequence({ requiresConfirmation: false, ticketWorkCard: false }), undefined)
  const hook = readFileSync(
    new URL('../src/components/features/channels/useChannelMessageActions.tsx', import.meta.url), 'utf8')
  assert.match(hook, /pendingDeleteConsequence === 'ticket_news'\s+\? t\('overhaul\.deleteTicketCardConsequences'\)/)
  for (const language of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
    const channels = JSON.parse(readFileSync(
      new URL(`../src/i18n/locales/${language}/channels.json`, import.meta.url), 'utf8')) as
      { overhaul: Record<string, string> }
    assert.ok(channels.overhaul.deleteTicketCardConsequences, language)
  }
})
