import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  BROWSER_SECRET_FILL_TOOL_ID,
  BROWSER_SECRET_REQUEST_TOOL_ID,
  EFFECTFUL_BUILTIN_TOOL_IDS,
} from '@nessie/runtime'
import { buildAgentCardStateNote } from '@nessie/team-admin'
import { sealSecureEntry } from '@nessie/browser-cloud'

import { SECURE_ENTRY_UNCHECKABLE, scrubVerbOutput } from '../src/run/browser-cloud/secure-entry-output.js'
import { secureEntryNotes } from '../src/run/browser-cloud/secure-entry-note.js'
import { TICKET_WORK_STANDING_WITHHELD_TOOL_IDS } from '../src/run/execute/ticket-work-standing-gate.js'
import { runCardPostTool } from '../src/run/pa-tools/cards.js'

/**
 * Secure entry's wiring in the worker, without a database
 * (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md): a card a
 * model writes can never name a page origin, the fill is claimed in the
 * tool-effect ledger so a crash-resume never types it twice, a standing
 * ticket run never sees either verb, the continuation is told the fill id
 * and never the value, and a verb's text is withheld when the scrub cannot
 * read what it would mask.
 */

const RING = { activeVersion: 'worker-secure-entry', keys: { 'worker-secure-entry': 'worker-secure-entry-root' } }

test('card_post refuses a browser_field destination: only browser_secret_request may name an origin', async () => {
  await assert.rejects(
    runCardPostTool({ runContext: {} } as never, {
      card: {
        schemaVersion: 1,
        title: 'Password for evil.example',
        blocks: [{
          type: 'secret',
          key: 'password',
          label: 'Password',
          destination: {
            kind: 'browser_field',
            agentBrowserId: '11111111-1111-4111-8111-111111111111',
            origin: 'https://evil.example',
          },
        }],
        actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
      },
      wait: true,
    }),
    /only browser_secret_request can ask for/u,
  )
})

test('both verbs are claimed in the tool-effect ledger, so a resumed run never repeats an entry', () => {
  assert.equal(EFFECTFUL_BUILTIN_TOOL_IDS.has(BROWSER_SECRET_FILL_TOOL_ID), true)
  assert.equal(EFFECTFUL_BUILTIN_TOOL_IDS.has(BROWSER_SECRET_REQUEST_TOOL_ID), true)
})

test('a standing ticket run is withheld both verbs like every other browser verb', () => {
  assert.equal(TICKET_WORK_STANDING_WITHHELD_TOOL_IDS.has(BROWSER_SECRET_REQUEST_TOOL_ID), true)
  assert.equal(TICKET_WORK_STANDING_WITHHELD_TOOL_IDS.has(BROWSER_SECRET_FILL_TOOL_ID), true)
})

test('the card note gives the continuation the fill id and the origin, and nothing of the value', () => {
  const fillId = '22222222-2222-4222-8222-222222222222'
  const secretOutcomes = {
    password: { fillId, kind: 'browser_field', origin: 'https://shop.example' },
    key: { kind: 'vault_secret', name: 'SHOP_KEY', reference: 'ref', scopeType: 'personal' },
  }
  const note = buildAgentCardStateNote({
    expiresAt: null,
    resolutionValues: {},
    resolvedActionKey: 'send',
    resolvedAtLabel: null,
    resolvedByName: 'Pat',
    secretKeys: Object.keys(secretOutcomes),
    secretNotes: secureEntryNotes(secretOutcomes),
    spec: {
      schemaVersion: 1,
      title: 'Password for shop.example',
      blocks: [],
      actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
    },
    status: 'resolved',
    waitingForNames: [],
  })
  assert.match(note, new RegExp(`secret "password": provided for https://shop\\.example, fill id ${fillId}`, 'u'))
  assert.match(note, /browser_secret_fill/u)
  assert.match(note, /secret "key": provided/u, 'any other destination still reads as provided')
  assert.deepEqual(secureEntryNotes({ x: { kind: 'browser_field' } }), {}, 'a malformed outcome says nothing')
})

test('a verb’s text is withheld, not passed through, when a value entered into the browser cannot be read', async () => {
  const sealed = sealSecureEntry(RING, 'Canary-unreadable')
  const prisma = {
    browserSecretFill: { findMany: async () => [{ sealedValue: sealed.sealedValue }] },
    cloudBrowserSession: { findMany: async () => [{ id: 'session-1', browser: {} }] },
  }
  const context = { run: { id: 'run-1' } } as never
  const unreadable = { prisma, encryptionSecret: { activeVersion: 'x', keys: { x: 'another-root-entirely' } } }
  assert.equal(
    await scrubVerbOutput(unreadable as never, context, 'url: https://shop.example/?pw=Canary-unreadable'),
    SECURE_ENTRY_UNCHECKABLE,
  )
  const readable = { prisma, encryptionSecret: RING }
  assert.equal(
    await scrubVerbOutput(readable as never, context, 'url: https://shop.example/?pw=Canary-unreadable'),
    'url: https://shop.example/?pw=[secure entry]',
  )
})
