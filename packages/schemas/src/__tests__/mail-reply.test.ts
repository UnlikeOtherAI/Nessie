import assert from 'node:assert/strict'
import test from 'node:test'
import { mailReplyRecipients } from '../mail-reply.js'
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
