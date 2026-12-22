import assert from 'node:assert/strict'
import test from 'node:test'

import {
  classifyOutboxSenderPacing,
  planOutboxSendAllOffsets,
} from '../src/outbox/pacing.js'

test('classifyOutboxSenderPacing treats Gmail, M365, and unknown SMTP as conservative mailbox senders', () => {
  assert.equal(classifyOutboxSenderPacing({ channel: 'email', gmailProviderAccountId: 'acct-1' }), 'mailbox')
  assert.equal(classifyOutboxSenderPacing({ channel: 'email', smtpHost: 'smtp.gmail.com' }), 'mailbox')
  assert.equal(classifyOutboxSenderPacing({ channel: 'email', smtpHost: 'smtp.office365.com' }), 'mailbox')
  assert.equal(classifyOutboxSenderPacing({ channel: 'email', smtpHost: 'mail.mycompany.cz' }), 'mailbox')
  assert.equal(classifyOutboxSenderPacing({ channel: 'email' }), 'mailbox')
})

test('classifyOutboxSenderPacing detects transactional relays for micro-batch delivery', () => {
  for (const smtpHost of [
    'email-smtp.eu-west-1.amazonaws.com',
    'smtp.sendgrid.net',
    'smtp.postmarkapp.com',
    'smtp.mailgun.org',
    'smtp.resend.com',
    'smtp-relay.brevo.com',
    'smtp.sparkpostmail.com',
    'mail.smtp2go.com',
  ]) {
    assert.equal(
      classifyOutboxSenderPacing({ channel: 'email', smtpHost }),
      'relay',
      `expected ${smtpHost} to classify as relay`,
    )
  }
})

test('planOutboxSendAllOffsets paces mailbox senders with human-like jitter that widens past 20 items', () => {
  const fixedRandom = () => 0.5
  const offsets = planOutboxSendAllOffsets(25, { channel: 'email', kind: 'mailbox', random: fixedRandom })
  assert.equal(offsets.length, 25)
  assert.equal(offsets[0], 1_000)
  // Items 1..19 gap at random=0.5 is 45_000 + 0.5 * 50_000 = 70_000 ms
  assert.equal(offsets[1]! - offsets[0]!, 70_000)
  assert.equal(offsets[19]! - offsets[18]!, 70_000)
  // Item 20+ gap widens to 90_000 + 0.5 * 70_000 = 125_000 ms
  assert.equal(offsets[20]! - offsets[19]!, 125_000)
  for (let i = 1; i < offsets.length; i++) {
    assert.ok(offsets[i]! > offsets[i - 1]!, 'offsets must be strictly increasing')
  }
})

test('planOutboxSendAllOffsets paces transactional relays in micro-batches of 10', () => {
  const fixedRandom = () => 0.5
  const offsets = planOutboxSendAllOffsets(15, { channel: 'email', kind: 'relay', random: fixedRandom })
  assert.equal(offsets.length, 15)
  assert.equal(offsets[0], 1_000)
  // Within batch 0 (items 1..9): 400 + 0.5 * 500 = 650 ms
  assert.equal(offsets[1]! - offsets[0]!, 650)
  assert.equal(offsets[9]! - offsets[8]!, 650)
  // Between batch 0 and batch 1 (item 10): 4000 + 0.5 * 4000 = 6000 ms
  assert.equal(offsets[10]! - offsets[9]!, 6_000)
  assert.equal(offsets[11]! - offsets[10]!, 650)
})

test('planOutboxSendAllOffsets paces SMS smoothly and handles empty/single lists', () => {
  const fixedRandom = () => 0.5
  const sms = planOutboxSendAllOffsets(3, { channel: 'sms', kind: 'relay', random: fixedRandom })
  assert.deepEqual(sms, [1_000, 3_500, 6_000])
  assert.deepEqual(planOutboxSendAllOffsets(0, { channel: 'email', kind: 'mailbox' }), [])
  assert.deepEqual(planOutboxSendAllOffsets(1, { channel: 'email', kind: 'mailbox' }), [1_000])
})
