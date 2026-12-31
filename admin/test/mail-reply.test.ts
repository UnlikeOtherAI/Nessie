import assert from 'node:assert/strict'
import test from 'node:test'
import { type ConnectedMailMessage } from '@nessie/schemas'
import {
  initialMailReplyDraft, mailComposeReplyHeaders, undeliverableRecipientErrors,
} from '../src/components/features/connected-mail/mail-compose-draft.js'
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

test('a reply carries the answered message’s whole chain, and never another message’s', () => {
  const chain = ['Root@Example.test', 'Original@example.test']
  const answered = { ...original, replyReferences: chain }
  assert.deepEqual(mailComposeReplyHeaders(answered).references, chain)
  assert.deepEqual(mailComposeReplyHeaders(answered, { inReplyTo: '<original@example.test>' }).references, chain)
  assert.equal(mailComposeReplyHeaders(answered, { inReplyTo: 'frozen-original@example.test' }).references, undefined)
})

test('a refused domain is named on the field that holds it', () => {
  const draft = { to: 'ada@example.test, bob@Exmaple.org', cc: '', bcc: 'eve@exmaple.org', subject: '', body: '' }
  const named = (domains: string) => `cannot receive: ${domains}`
  assert.deepEqual(undeliverableRecipientErrors(draft, { domains: [{ domain: 'exmaple.org', problem: 'missing' }] }, named),
    { to: 'cannot receive: exmaple.org', bcc: 'cannot receive: exmaple.org' })
  assert.deepEqual(undeliverableRecipientErrors(draft, undefined, named), {})
  assert.deepEqual(undeliverableRecipientErrors(draft, { domains: [{ domain: 'maple.org', problem: 'missing' }] }, named), {})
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
