import assert from 'node:assert/strict'
import test from 'node:test'
import { authenticatedSender, extractNewEmailText, inboundSpamReason, isOversizeEmailStub } from '../src/mail-processing.js'

const pass = { spam: 'PASS', virus: 'PASS', spf: 'PASS', dkim: 'PASS', dmarc: 'PASS' }
test('mailbox trust bypasses only a spam verdict with authenticated aligned From', () => {
  assert.equal(inboundSpamReason({ ...pass, spam: 'FAIL' }, false), 'provider_spam')
  assert.equal(inboundSpamReason({ ...pass, spam: 'FAIL' }, true), null)
  assert.equal(inboundSpamReason({ ...pass, spam: 'FAIL', virus: 'FAIL' }, true), 'malware')
  assert.equal(inboundSpamReason({ ...pass, spam: 'FAIL', dmarc: 'FAIL' }, true), 'authentication_failed')
  assert.equal(inboundSpamReason({ ...pass, spam: 'FAIL', dmarc: null }, true), 'provider_spam')
  assert.equal(authenticatedSender({ spf: 'PASS' }), false, 'SPF alone proves the envelope, not From')
})
test('extracts repeated trailing history and a structural signature without altering the original', () => {
  const body = 'Díky, pátek sedí.\n-- \nPetra\n\n> Earlier question\n> Second line'
  assert.equal(extractNewEmailText(body, ['Earlier question\nSecond line']), 'Díky, pátek sedí.')
  assert.ok(body.includes('Petra'))
})
test('inline replies, quoted excerpts and the only body are preserved conservatively', () => {
  const inline = '> First question\nPrvní odpověď.\n> Second question\nDruhá odpověď.'
  assert.equal(extractNewEmailText(inline, ['First question\nSecond question']), inline)
  const excerpt = 'Please review this:\n> A meaningful excerpt not from this correspondence'
  assert.equal(extractNewEmailText(excerpt, ['unrelated']), excerpt)
  assert.equal(extractNewEmailText('> The entire body', ['The entire body']), '> The entire body')
})
test('does not remove multilingual prose just because it resembles a reply separator', () => {
  const body = 'On Friday I wrote the full report.\nEl viernes escribí el informe.\nV pátek jsem napsal zprávu.'
  assert.equal(extractNewEmailText(body, []), body)
})

test('an intentionally quoted historical excerpt remains searchable without a reliable structural boundary', () => {
  const body = 'Please consider this exact wording:\n> Earlier question'
  assert.equal(extractNewEmailText(body, ['Earlier question']), body)
})

test('oversize placeholders are identified by their exact platform receipt binding', () => {
  const stub = { mailboxId: 'mailbox-one', receiptId: 'receipt-one:mailbox-one',
    rfcMessageId: 'oversize-receipt-one@invalid' }
  assert.equal(isOversizeEmailStub(stub), true)
  assert.equal(isOversizeEmailStub({ ...stub, receiptId: 'receipt-two:mailbox-one' }), false)
  assert.equal(isOversizeEmailStub({ ...stub, mailboxId: 'mailbox-two' }), false)
})
