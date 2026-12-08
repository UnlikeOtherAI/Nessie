import assert from 'node:assert/strict'
import test from 'node:test'
import { type ConnectedMailMessage } from '@nessie/schemas'
import { initialMailReplyDraft, mailComposeReplyHeaders } from '../src/components/features/connected-mail/mail-compose-draft.js'
import { mailReplyPath } from '../src/facades/mail/hooks.js'

const original: ConnectedMailMessage = {
  id: 'original', threadId: 'provider/thread', messageId: 'original@example.test', inReplyTo: 'parent@example.test',
  from: 'Sender <sender@example.test>', to: ['decisions@example.test'], cc: ['me@example.test', 'colleague@example.test'],
  subject: 'Decisions', receivedAt: null, attachments: [], blockedRemoteContent: false, body: 'Original', bodyFormat: 'text',
}

test('Reply and Reply all prefill the shared composer without copying the original body or hidden recipients', () => {
  assert.deepEqual(initialMailReplyDraft(original, 'me@example.test', 'all'), {
    to: 'sender@example.test, decisions@example.test', cc: 'colleague@example.test', bcc: '',
    subject: 'Re: Decisions', body: '',
  })
  assert.deepEqual(initialMailReplyDraft(original, 'me@example.test', 'sender'), {
    to: 'sender@example.test', cc: '', bcc: '', subject: 'Re: Decisions', body: '',
  })
})

test('Reply all uses the same compose route with exact escaped original references and folder', () => {
  assert.equal(mailReplyPath({ source: 'mailbox', accountId: 'account', folder: 'Project mail' }, original, 'all'),
    '/channels/inbox/mail/mailbox/account/compose?threadId=provider%2Fthread&reply=original&replyAll=1&folder=Project%20mail')
})

test('card Edit preserves the server original across reload and cannot retarget it through another route message', () => {
  const frozen = { inReplyTo: 'frozen-original@example.test', threadId: 'frozen-provider-thread' }
  assert.deepEqual(mailComposeReplyHeaders(undefined, frozen), {
    inReplyTo: frozen.inReplyTo, providerThreadId: frozen.threadId,
  })
  assert.deepEqual(mailComposeReplyHeaders(original, frozen), {
    inReplyTo: frozen.inReplyTo, providerThreadId: frozen.threadId,
  })
  assert.deepEqual(mailComposeReplyHeaders(original), {
    inReplyTo: original.messageId, providerThreadId: original.threadId,
  })
})
