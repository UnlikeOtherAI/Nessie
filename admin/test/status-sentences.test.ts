import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  AgentStatusSchema,
  AgentTriggerStatusSchema,
  EXECUTOR_CODING_SESSION_CLOSE_REASONS,
  ExecutorAvailabilityReasonSchema,
  ExecutorCodingSessionStatusSchema,
  ExecutorStatusSchema,
  RunStatusSchema,
  TicketTriggerDeliverySourceSchema,
} from '@nessie/schemas'
import {
  CONNECTION_STATUS_WORDS,
  agentStatusSentence,
  availabilityReasonWords,
  companionStatusWords,
  computerStatusSentence,
  connectionStatusSentence,
  deliverySourceWords,
  deliveryStatusSentence,
  runStatusSentence,
  sessionReasonWords,
  sessionStatusSentence,
  triggerStatusSentence,
  type ConnectionStatusValue,
  type StatusSentence,
} from '../src/lib/status-sentences.js'

const statusCatalog = JSON.parse(readFileSync(
  new URL('../src/i18n/locales/en-GB/statusSentences.json', import.meta.url), 'utf8',
)) as Record<string, Record<string, unknown>>

test('every status and reason code has a catalog entry for translation lint', () => {
  const sentenceSections: Record<string, readonly string[]> = {
    agent: AgentStatusSchema.options,
    trigger: AgentTriggerStatusSchema.options,
    delivery: ['pending', 'delivered', 'failed', 'skipped', 'skipped_overlap'],
    run: RunStatusSchema.options,
    computer: ExecutorStatusSchema.options,
    session: ExecutorCodingSessionStatusSchema.options,
    connection: [
      'active', 'connected', 'connecting', 'disabled', 'disconnected',
      'error', 'expired', 'needs_reauthorization', 'paused', 'pending_setup',
    ],
  }
  for (const [section, values] of Object.entries(sentenceSections)) {
    for (const value of values) {
      const entry = statusCatalog[section]?.[value] as { label?: string; sentence?: string } | undefined
      assert.ok(entry?.label && entry.sentence, `${section}.${value} must have label and sentence`)
    }
  }
  for (const [section, values] of Object.entries({
    deliverySource: [...TicketTriggerDeliverySourceSchema.options, 'manual', 'scheduler', 'document', 'binding'],
    sessionReason: [...EXECUTOR_CODING_SESSION_CLOSE_REASONS, 'host_lost', 'agent_missing'],
    availability: [...ExecutorAvailabilityReasonSchema.options.filter((value) => value !== 'ready'), 'other'],
    companion: ['awaiting_confirmation', 'running', 'stopped', 'stopping'],
  })) {
    for (const value of values) {
      assert.ok(statusCatalog[section]?.[value], `${section}.${value} must have catalog copy`)
    }
  }
  assert.ok(statusCatalog.unknown?.label && statusCatalog.unknown.sentence)
})

// A raw value on screen is the defect this module exists to remove, so the
// shape of every answer is asserted, not only the words.
const assertReadable = (value: string, answer: StatusSentence): void => {
  assert.notEqual(answer.label, value, `${value} must not be shown as itself`)
  assert.doesNotMatch(answer.label, /_/u, `${value}'s label must not be an enum`)
  assert.doesNotMatch(answer.sentence, /_/u, `${value}'s sentence must not carry an enum`)
  assert.match(answer.sentence, /[.]$/u, `${value}'s sentence must be a sentence`)
}

test('every agent state has words, not its enum', () => {
  for (const status of AgentStatusSchema.options) {
    assertReadable(status, agentStatusSentence(status))
  }
  assert.equal(agentStatusSentence('waiting_approval').label, 'Waiting for approval')
  assert.equal(agentStatusSentence('executing').tone, 'accent')
})

test('a schedule that must be reauthorized says so and says what to do', () => {
  for (const status of AgentTriggerStatusSchema.options) {
    assertReadable(status, triggerStatusSentence(status))
  }
  const repair = triggerStatusSentence('needs_reauthorization')
  assert.equal(repair.label, 'Needs attention')
  assert.match(repair.sentence, /reauthorise it/u)
  assert.equal(triggerStatusSentence('paused').label, 'Turned off')
})

test('every delivery outcome is a word', () => {
  for (const status of ['pending', 'delivered', 'failed', 'skipped', 'skipped_overlap']) {
    assertReadable(status, deliveryStatusSentence(status))
  }
})

test('a computer waiting for its pairing is not finished, with the remedy', () => {
  for (const status of ExecutorStatusSchema.options) {
    assertReadable(status, computerStatusSentence(status))
  }
  const pending = computerStatusSentence('pending_pairing')
  assert.equal(pending.label, 'Not finished')
  assert.match(pending.sentence, /keep Nessie Computer open/u)
})

test('every coding session state is a word', () => {
  for (const status of ExecutorCodingSessionStatusSchema.options) {
    assertReadable(status, sessionStatusSentence(status))
  }
  assert.equal(sessionStatusSentence('waiting_for_input').label, 'Waiting for input')
})

test('anything connected speaks in the five words', () => {
  const values: ConnectionStatusValue[] = [
    'active', 'connected', 'connecting', 'disabled', 'disconnected',
    'error', 'expired', 'needs_reauthorization', 'paused', 'pending_setup',
  ]
  for (const value of values) {
    const answer = connectionStatusSentence(value)
    assertReadable(value, answer)
    assert.ok(
      (CONNECTION_STATUS_WORDS as readonly string[]).includes(answer.label),
      `${value} reads "${answer.label}", outside the five words`,
    )
  }
  assert.equal(connectionStatusSentence('pending_setup').label, 'Not finished')
  assert.equal(connectionStatusSentence('needs_reauthorization').label, 'Needs attention')
  assert.equal(connectionStatusSentence('expired').label, 'Needs attention')
})

test('a value nobody has worded yet never reaches the screen as itself', () => {
  for (const describe of [
    agentStatusSentence,
    triggerStatusSentence,
    deliveryStatusSentence,
    computerStatusSentence,
    sessionStatusSentence,
    connectionStatusSentence,
  ]) {
    const answer = describe('some_future_state')
    assert.equal(answer.label, 'Unknown')
    assertReadable('some_future_state', answer)
  }
  // `hasOwnProperty`, not `in`: an inherited name is not a state either.
  assert.equal(connectionStatusSentence('toString').label, 'Unknown')
})

test('why a coding session stopped reads as words, even for a reason not met yet', () => {
  // The close vocabulary the server stores, plus what a daemon reports itself.
  for (const reason of [...EXECUTOR_CODING_SESSION_CLOSE_REASONS, 'host_lost', 'agent_missing']) {
    const words = sessionReasonWords(reason)
    assert.notEqual(words, reason.replaceAll('_', ' '), `${reason} has words of its own`)
    assert.doesNotMatch(words, /_/u, reason)
  }
  // The wire grammar is open, so a new reason still never shows its underscores.
  assert.equal(sessionReasonWords('disk_full'), 'disk full')
  assert.equal(sessionReasonWords('toString'), 'toString')
})

test('a computer that cannot take a run says why in words', () => {
  for (const reason of ExecutorAvailabilityReasonSchema.options.filter((value) => value !== 'ready')) {
    const words = availabilityReasonWords(reason)
    assert.doesNotMatch(words, /_/u, reason)
    assert.notEqual(words, availabilityReasonWords(undefined), `${reason} has words of its own`)
  }
  assert.equal(availabilityReasonWords('descriptor_unreviewed'), 'its owner has not approved this on the computer yet')
  assert.equal(availabilityReasonWords(undefined), 'no computer that can do this is online')
})

test('the desktop app’s own computer process says its state in words', () => {
  for (const status of ['awaiting_confirmation', 'running', 'stopped', 'stopping']) {
    assert.doesNotMatch(companionStatusWords(status), /_/u, status)
  }
  assert.equal(companionStatusWords('awaiting_confirmation'), 'Waiting for you to confirm it on this computer')
  assert.equal(companionStatusWords('some_future_state'), 'Unknown')
})

test('a delivery says which door it came through in words', () => {
  for (const source of [...TicketTriggerDeliverySourceSchema.options, 'manual', 'scheduler', 'document', 'binding']) {
    const words = deliverySourceWords(source)
    assert.notEqual(words, source, `${source} has words of its own`)
    assert.doesNotMatch(words, /_/u, source)
  }
  // No source is a person's Run now; a door not met yet reads as its words.
  assert.equal(deliverySourceWords(undefined), 'Run now')
  assert.equal(deliverySourceWords('future_door'), 'future door')
})

test('every run state a delivery can point at is a word', () => {
  for (const status of RunStatusSchema.options) {
    assertReadable(status, runStatusSentence(status))
  }
  assert.equal(runStatusSentence('failed').tone, 'danger')
})
