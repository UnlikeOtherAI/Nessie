import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { deriveMailSendOutcome } from '../src/components/features/connected-mail/mail-send-outcome.js'

const here = dirname(fileURLToPath(import.meta.url))
const source = (relativePath: string): string => readFileSync(join(here, relativePath), 'utf8')

const ACTION_ID = '77000000-0000-4000-8000-000000000099'
const futureIso = () => new Date(Date.now() + 60_000).toISOString()
const pastIso = () => new Date(Date.now() - 5_000).toISOString()

const baseInput = {
  gmailAction: undefined,
  heldSend: undefined,
  mailboxAction: undefined,
  mailboxActionId: undefined,
  mailboxNeedsCheck: undefined,
  sent: null,
}

test('mailbox held send stays in composer during Undo window, then transitions directly to delivering and sent', () => {
  const duringHold = deriveMailSendOutcome({
    ...baseInput,
    activeHeldSend: { actionId: ACTION_ID, sendAfter: futureIso() },
    source: 'mailbox',
    universalAction: { id: ACTION_ID, state: 'held' },
  })
  assert.equal(duringHold, null, 'during the Undo window the locked composer + Undo toast stay active')

  for (const universalAction of [
    undefined,
    { id: ACTION_ID, state: 'held' as const },
    { id: ACTION_ID, state: 'dispatching' as const },
  ]) {
    const afterExpiry = deriveMailSendOutcome({
      ...baseInput,
      activeHeldSend: { actionId: ACTION_ID, sendAfter: pastIso() },
      source: 'mailbox',
      universalAction,
    })
    assert.deepEqual(
      afterExpiry,
      { id: ACTION_ID, isDispatching: true, kind: 'checking' },
      `once sendAfter passes (state=${universalAction?.state ?? 'loading'}), the form must never reopen unlocked`,
    )
  }

  const settledSent = deriveMailSendOutcome({
    ...baseInput,
    activeHeldSend: { actionId: ACTION_ID, sendAfter: pastIso() },
    source: 'mailbox',
    universalAction: { id: ACTION_ID, state: 'sent' },
  })
  assert.deepEqual(settledSent, { id: ACTION_ID, kind: 'sent' })

  const settledUnknown = deriveMailSendOutcome({
    ...baseInput,
    activeHeldSend: { actionId: ACTION_ID, sendAfter: pastIso() },
    source: 'mailbox',
    universalAction: { id: ACTION_ID, state: 'delivery_unknown' },
  })
  assert.deepEqual(settledUnknown, { id: ACTION_ID, kind: 'delivery_unknown' })

  for (const state of ['cancelled', 'ready'] as const) {
    const undone = deriveMailSendOutcome({
      ...baseInput,
      activeHeldSend: { actionId: ACTION_ID, sendAfter: pastIso() },
      source: 'mailbox',
      universalAction: { id: ACTION_ID, state },
    })
    assert.equal(undone, null, `a ${state} action returns to the editable composer`)
  }
})

test('microsoft held send also stays in delivering outcome once sendAfter elapses', () => {
  const afterExpiry = deriveMailSendOutcome({
    ...baseInput,
    activeHeldSend: { actionId: ACTION_ID, sendAfter: pastIso() },
    source: 'microsoft',
    universalAction: { id: ACTION_ID, state: 'held' },
  })
  assert.deepEqual(afterExpiry, { id: ACTION_ID, isDispatching: true, kind: 'checking' })

  const settledSent = deriveMailSendOutcome({
    ...baseInput,
    activeHeldSend: { actionId: ACTION_ID, sendAfter: pastIso() },
    source: 'microsoft',
    universalAction: { id: ACTION_ID, state: 'sent' },
  })
  assert.deepEqual(settledSent, { id: ACTION_ID, kind: 'sent' })
})

test('connected mail composer keeps composer locked for pending held sends and mailbox connect waits for accounts invalidation', () => {
  const compose = source('../src/components/features/connected-mail/ConnectedMailCompose.tsx')
  const inboxHooks = source('../src/facades/mail/inbox-hooks.ts')
  const mailboxHooks = source('../src/facades/mailbox-connections/hooks.ts')

  assert.match(compose, /hasPendingHeldSend/)
  assert.match(compose, /activeHeldSend,/)
  assert.match(inboxHooks, /!query\.state\.data \|\| LIVE_SEND_STATES\.has\(query\.state\.data\.state\)/)
  assert.match(mailboxHooks, /accountKeys\.all/)
  assert.match(mailboxHooks, /connectedMailKeys\.summary\(\)/)
  assert.match(mailboxHooks, /useConnectMailbox = \(\) =>[\s\S]*?waitForInvalidation: true/)
})
