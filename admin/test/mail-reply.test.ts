import assert from 'node:assert/strict'
import test from 'node:test'
import { type ConnectedMailMessage } from '@nessie/schemas'
import { initialMailReplyDraft, mailComposeReplyHeaders } from '../src/components/features/connected-mail/mail-compose-draft.js'
import { mailComposeOriginal } from '../src/components/features/connected-mail/connected-mail-page-helpers.js'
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

test('direct and chat-style reply links keep an original separate from new and provider drafts', () => {
  const read = (search: string) => mailComposeOriginal(new URLSearchParams(search))
  assert.deepEqual(read('threadId=t&reply=m&replyAll=1'), { forward: false, threadId: 't', messageId: 'm' })
  assert.deepEqual(read('threadId=t&forward=m'), { forward: true, threadId: 't', messageId: 'm' })
  assert.deepEqual(read('threadId=t&mode=forward&reply=m'), { forward: true, threadId: 't', messageId: 'm' })
  assert.deepEqual(read('threadId=t'), { forward: false, threadId: 't', messageId: 'latest' })
  assert.deepEqual(read('reply=m'), { forward: false, threadId: undefined, messageId: 'm' })
  for (const query of ['', 'threadId=t&mode=new', 'threadId=t&draftId=d', 'threadId=t&agentCard=c', 'compose=c&new=1']) {
    assert.equal(read(query), undefined)
  }
})
