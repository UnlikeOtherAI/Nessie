import assert from 'node:assert/strict'
import test from 'node:test'
import { mailReplyRecipients, replyReferencesOf, replyThreadHeaders } from '../mail-reply.js'
import { EmailTriggerReplyInputSchema } from '../email-trigger-replies.js'

test('Reply all preserves a project mailbox while excluding the selected From identity and duplicates', () => {
  const message = {
    from: 'Deepwater <HELLO@deepwater.live>',
    to: ['Project <hello@unlikeotherai.com>', 'HELLO@deeptest.live', 'hello@deepwater.live'],
    cc: ['hello@deeptest.live', '"Project, decisions" <HELLO@unlikeotherai.com>', 'other@example.test'],
  }
  assert.deepEqual(mailReplyRecipients(message, 'hello@deeptest.live', 'all'), {
    to: ['hello@deepwater.live', 'hello@unlikeotherai.com'], cc: ['other@example.test'],
  })
  assert.deepEqual(mailReplyRecipients(message, 'hello@deeptest.live'), {
    to: ['hello@deepwater.live'], cc: [],
  })
})

test('RFC Reply-To is the reply target; quoted display-name commas are not recipient separators', () => {
  assert.deepEqual(mailReplyRecipients({
    from: 'office@example.test', replyTo: '"Petra, finance" <PETRA@example.test>',
    to: ['owner@example.test'], cc: ['Petra <petra@example.test>', 'Copy <copy@example.test>'],
  }, 'Owner <owner@example.test>', 'all'), { to: ['petra@example.test'], cc: ['copy@example.test'] })
})

test('a Reply-To that names several addresses is answered at each of them', () => {
  const message = { from: 'noreply@example.test', to: ['owner@example.test'], cc: [] }
  const replyTo = '"Desk, first floor" <desk@example.test>, Sales <SALES@example.test>, desk@example.test'
  assert.deepEqual(mailReplyRecipients({ ...message, replyTo }, 'owner@example.test').to,
    ['desk@example.test', 'sales@example.test'])
  // A form that puts the mailbox itself there leaves only its sender to answer.
  assert.deepEqual(mailReplyRecipients({ ...message, from: 'ada@example.test', replyTo: 'Owner <OWNER@example.test>' },
    'owner@example.test').to, ['ada@example.test'])
  // One that cannot be read is never replaced by a guess.
  assert.deepEqual(mailReplyRecipients({ ...message, replyTo: 'undisclosed-recipients:;' }, 'owner@example.test').to, [])
})

test('an outgoing original excludes itself while Reply all retains its actual correspondents', () => {
  assert.deepEqual(mailReplyRecipients({
    from: 'owner@example.test', to: ['recipient@example.test'], cc: ['copy@example.test'],
  }, 'OWNER@example.test', 'all'), { to: ['recipient@example.test'], cc: ['copy@example.test'] })
})

test('malformed, injected and multi-mailbox entries cannot become a guessed recipient', () => {
  assert.deepEqual(mailReplyRecipients({
    from: 'one@example.test, two@example.test',
    to: ['Name <valid@example.test>', 'bad address', 'one <a@example.test>, two <b@example.test>'],
    cc: ['safe@example.test\r\nBcc: victim@example.test', 'Name <valid@example.test>'],
  }, 'owner@example.test', 'all'), { to: ['valid@example.test'], cc: [] })
})

test('ordinary Reply all does not add addresses or a mode to the private automatic reply grant', () => {
  const reply = { text: 'Thanks', message: { kind: 'provider', messageId: 'message', threadId: 'thread' } }
  assert.equal(EmailTriggerReplyInputSchema.safeParse(reply).success, true)
  for (const extra of [{ cc: ['copy@example.test'] }, { bcc: ['hidden@example.test'] }, { replyAll: true }]) {
    assert.equal(EmailTriggerReplyInputSchema.safeParse({ ...reply, ...extra }).success, false)
  }
})

test('a reply carries the whole chain of the message it answers, in its senders’ own spelling', () => {
  assert.deepEqual(replyReferencesOf({
    messageId: '<CAF-Third@mail.example.test>', inReplyTo: '<Second@Example.test>',
    references: ['<First@Example.test>', '<Second@Example.test>'],
  }), ['First@Example.test', 'Second@Example.test', 'CAF-Third@mail.example.test'])
  // A sender that wrote no References still names what it answered.
  assert.deepEqual(replyReferencesOf({ messageId: '<B@x.test>', inReplyTo: '<A@x.test>', references: [] }),
    ['A@x.test', 'B@x.test'])
  assert.deepEqual(replyReferencesOf({ messageId: null, inReplyTo: '<A@x.test>', references: [] }), [])
  const long = replyReferencesOf({ messageId: 'own@x.test', inReplyTo: null,
    references: Array.from({ length: 60 }, (_, index) => `<m${index}@x.test>`) })
  assert.equal(long.length, 30)
  assert.deepEqual([long[0], long.at(-2), long.at(-1)], ['m0@x.test', 'm59@x.test', 'own@x.test'])
})

test('only what a header can carry becomes part of the chain', () => {
  assert.deepEqual(replyReferencesOf({ messageId: '<own@x.test> (added by a gateway)', inReplyTo: null,
    references: ['<a@x.test><b@x.test>', '<spaced id@x.test>', '<háček@x.test>', '<bell\u0007@x.test>', '<c@x.test>'] }),
  ['a@x.test', 'b@x.test', 'c@x.test', 'own@x.test'])
  assert.deepEqual(replyReferencesOf({ messageId: `<${'l'.repeat(960)}@x.test>`, inReplyTo: null, references: [] }), [],
    'an id that needs more than one line cannot be repeated')
  assert.deepEqual(replyThreadHeaders({ inReplyTo: 'own@x.test> (added by a gateway)', references: [] }), {},
    'a reply without a usable id still leaves')
})

test('a lower-cased parent takes its spelling from the chain, and stands alone without one', () => {
  assert.deepEqual(replyThreadHeaders({ inReplyTo: 'caf-third@mail.example.test',
    references: ['First@Example.test', 'CAF-Third@mail.example.test'] }), {
    inReplyTo: 'CAF-Third@mail.example.test', references: ['First@Example.test', 'CAF-Third@mail.example.test'],
  })
  assert.deepEqual(replyThreadHeaders({ inReplyTo: '<One@x.test>' }),
    { inReplyTo: 'One@x.test', references: ['One@x.test'] })
  assert.deepEqual(replyThreadHeaders({ references: ['One@x.test'] }), {})
})
