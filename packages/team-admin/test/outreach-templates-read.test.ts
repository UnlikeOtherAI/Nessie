import assert from 'node:assert/strict'
import test from 'node:test'

import type { MessageTemplateVariant } from '@prisma/client'

import { currentMessageTemplateVariants } from '../src/outreach/templates-read.js'

/** The wording a template shows: each channel × language's newest, and an older approved one still sending. */

const variant = (channel: string, language: string, revision: number, approvalState = 'not_required') =>
  ({ approvalState, channel, id: `${channel}-${language}-${revision}`, language, revision }) as MessageTemplateVariant

test('each channel and language shows its newest revision', () => {
  const shown = currentMessageTemplateVariants([variant('sms', 'en', 1), variant('sms', 'en', 2),
    variant('sms', 'cs', 1), variant('email', 'de', 3)])
  assert.deepEqual(shown.map((row) => row.id), ['email-de-3', 'sms-cs-1', 'sms-en-2'])
})

test('an approved WhatsApp revision keeps showing while its successor is reviewed', () => {
  const shown = currentMessageTemplateVariants([variant('whatsapp', 'en', 1, 'approved'),
    variant('whatsapp', 'en', 2, 'approved'), variant('whatsapp', 'en', 3, 'submitted')])
  assert.deepEqual(shown.map((row) => row.id), ['whatsapp-en-3', 'whatsapp-en-2'])
  const settled = currentMessageTemplateVariants([variant('whatsapp', 'cs', 1, 'approved'),
    variant('whatsapp', 'cs', 2, 'approved')])
  assert.deepEqual(settled.map((row) => row.id), ['whatsapp-cs-2'])
})
