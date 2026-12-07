import assert from 'node:assert/strict'
import test from 'node:test'
import { EmailDraftPreviewSchema } from '../agent-email.js'

import {
  ChannelsInboxMarkReadInputSchema,
  ChannelsInboxUnreadResponseSchema,
  ConnectedMailComposeInputSchema,
  ConnectedMailDraftCreateInputSchema,
  ConnectedMailboxSendInputSchema,
  ConnectedMailFolderSchema,
  ConnectedMailMessageSchema,
  ConnectedMailOrganiseInputSchema,
  ConnectedMailSaveToDocsInputSchema,
  ConnectedMailThreadsQuerySchema,
  CreateTicketFromMailInputSchema,
  MailCalendarRsvpInputSchema,
  ShareMailToChannelInputSchema,
} from '../connected-mail.js'
import { SendMailAttachmentToFinanceInputSchema } from '../finance-cash.js'
import { reviewUrlForMailPresentation } from '../mail-surface-path.js'

test('connected mail compose input refuses a client-supplied sender', () => {
  const result = ConnectedMailComposeInputSchema.safeParse({
    body: 'Hello',
    from: 'spoofed@example.test',
    subject: 'Hi',
    to: ['recipient@example.test'],
  })
  assert.equal(result.success, false)
})

test('Gmail draft creation requires a stable idempotency key', () => {
  const base = { body: 'Hello', subject: 'Hi', to: ['recipient@example.test'] }
  assert.equal(ConnectedMailDraftCreateInputSchema.safeParse(base).success, false)
  assert.equal(ConnectedMailDraftCreateInputSchema.safeParse({
    ...base, idempotencyKey: '00000000-0000-4000-8000-000000000001',
  }).success, true)
})

test('SMTP send requires a stable idempotency key', () => {
  const base = { body: 'Hello', subject: 'Hi', to: ['recipient@example.test'] }
  assert.equal(ConnectedMailboxSendInputSchema.safeParse(base).success, false)
  assert.equal(ConnectedMailboxSendInputSchema.safeParse({
    ...base, idempotencyKey: '00000000-0000-4000-8000-000000000002',
  }).success, true)
})

test('connected mail compose input refuses line-break recipient and header injection', () => {
  const base = { body: 'Hello', subject: 'Hi', to: ['recipient@example.test'] }
  assert.equal(ConnectedMailComposeInputSchema.safeParse({
    ...base, to: ['recipient@example.test\r\nBcc: attacker@example.test'],
  }).success, false)
  assert.equal(ConnectedMailComposeInputSchema.safeParse({
    ...base, subject: 'Hi\nBcc: attacker@example.test',
  }).success, false)
  assert.equal(ConnectedMailComposeInputSchema.safeParse({
    ...base, inReplyTo: 'parent@example.test\r\nReferences: attacker@example.test',
  }).success, false)
})

test('connected mail recipients are bare normalized addresses', () => {
  const parsed = ConnectedMailComposeInputSchema.parse({
    body: 'Hello', cc: [' COPY@Example.Test '], subject: 'Hi', to: ['Person@Example.Test'],
  })
  assert.deepEqual(parsed.to, ['person@example.test'])
  assert.deepEqual(parsed.cc, ['copy@example.test'])
  assert.equal(ConnectedMailComposeInputSchema.safeParse({
    body: 'Hello', subject: 'Hi', to: ['Person <person@example.test>'],
  }).success, false)
})

test('connected mail list paging is bounded and query text is optional', () => {
  assert.deepEqual(ConnectedMailThreadsQuerySchema.parse({}), { pageSize: 25 })
  assert.equal(ConnectedMailThreadsQuerySchema.parse({ unreadOnly: 'false' }).unreadOnly, false)
  assert.equal(ConnectedMailThreadsQuerySchema.safeParse({ unreadOnly: '1' }).success, false)
  assert.equal(ConnectedMailThreadsQuerySchema.safeParse({ pageSize: 101 }).success, false)
  assert.equal(ConnectedMailThreadsQuerySchema.safeParse({ query: '   ' }).success, false)
})

test('connected mail messages retain a bounded normalized RFC Message-ID', () => {
  const message = {
    attachments: [],
    blockedRemoteContent: false,
    body: 'safe body',
    bodyFormat: 'text' as const,
    cc: [],
    from: 'sender@example.test',
    id: 'provider-message-id',
    inReplyTo: '<parent@example.test>',
    messageId: 'child@example.test',
    receivedAt: '2026-09-04T12:00:00.000Z',
    subject: 'Hello',
    threadId: 'provider-thread-id',
    to: ['recipient@example.test'],
  }
  assert.equal(ConnectedMailMessageSchema.safeParse(message).success, true)
  assert.equal(ConnectedMailMessageSchema.safeParse({ ...message, messageId: 'x'.repeat(1001) }).success, false)
  assert.equal(ConnectedMailMessageSchema.safeParse({ ...message, body: 'x'.repeat(100_001) }).success, false)
})

test('frozen mail previews keep the older shape and bound authorized attachment descriptors', () => {
  const draft = { approvalId: '11111111-1111-4111-8111-111111111111', mailboxAddress: 'support@example.test',
    to: ['customer@example.test'], cc: [], bcc: [], subject: 'Proposal', text: 'Complete reply',
    externalDisclosureSources: [], status: 'pending', expiresAt: '2099-10-13T12:00:00Z' }
  assert.deepEqual(EmailDraftPreviewSchema.parse(draft), draft)
  const file = { id: '22222222-2222-4222-8222-222222222222', kind: 'file', name: 'note.txt',
    contentType: 'text/plain', sizeBytes: '30', downloadUrl: '/api/attachments/file',
    thumbnailUrl: null, width: null, height: null, fetch: null }
  assert.equal(EmailDraftPreviewSchema.parse({ ...draft, attachments: [file] }).attachments?.length, 1)
  const complete = { ...draft, attachments: [file],
    replyReference: { occurredAt: '2026-10-13T12:00:00Z', coveredCount: 1 },
    coveredEmails: [{ id: '33333333-3333-4333-8333-333333333333',
      conversationId: '44444444-4444-4444-8444-444444444444', subject: 'Covered source subject',
      occurredAt: '2026-10-13T12:00:00Z', replyTarget: true }] }
  assert.deepEqual(EmailDraftPreviewSchema.parse(complete), complete,
    'The complete preview retains coverage context and bounded file descriptors together')
  const oversized = { ...draft, attachments: Array.from({ length: 11 }, () => file) }
  assert.equal(EmailDraftPreviewSchema.safeParse(oversized).success, false)
})

test('Wave 1 Channels Inbox, Microsoft, folder, organise, rich compose, Docs and bridge schemas validate cleanly', () => {
  assert.equal(
    reviewUrlForMailPresentation({
      accountId: 'acc-1',
      folder: 'Work/2026',
      mode: 'thread',
      source: 'microsoft',
      threadId: 'thr-1',
    }),
    '/channels/inbox/mail/microsoft/acc-1/threads/thr-1?folder=Work%2F2026',
  )
  const query = ConnectedMailThreadsQuerySchema.parse({
    filter: 'flagged',
    folder: 'Inbox',
    from: 'sender@example.test',
    pageSize: 10,
  })
  assert.equal(query.filter, 'flagged')
  assert.equal(
    ConnectedMailComposeInputSchema.safeParse({
      body: '<p>Hello</p>',
      documentIds: ['11111111-1111-4111-8111-111111111111'],
      format: 'rich',
      forwardedAttachments: [{
        accountId: '11111111-1111-4111-8111-111111111112',
        attachmentIndex: 0,
        messageId: 'm-1',
        source: 'microsoft',
        threadId: 't-1',
      }],
      holdMs: 15_000,
      subject: 'Rich',
      to: ['to@example.test'],
    }).success,
    true,
  )
  assert.equal(
    ConnectedMailFolderSchema.safeParse({
      id: 'inbox',
      name: 'Inbox',
      role: 'inbox',
      totalCount: 12,
      unreadCount: 3,
    }).success,
    true,
  )
  assert.equal(
    ConnectedMailOrganiseInputSchema.safeParse({
      action: 'move',
      targetFolder: 'Archive',
      threadIds: ['t-1', 't-2'],
    }).success,
    true,
  )
  assert.equal(
    ConnectedMailSaveToDocsInputSchema.safeParse({
      confirmSharedSpace: true,
      spaceId: '11111111-1111-4111-8111-111111111111',
      title: 'Invoice.pdf',
    }).success,
    true,
  )
  assert.equal(
    ChannelsInboxUnreadResponseSchema.safeParse({
      direct: [],
      directUnreadTotal: 0,
      projects: [],
      projectsUnreadTotal: 0,
      shared: [],
      sharedUnreadTotal: 0,
      threadsUnreadTotal: 2,
    }).success,
    true,
  )
  assert.equal(
    ChannelsInboxMarkReadInputSchema.safeParse({ scope: 'threads' }).success,
    true,
  )
  assert.equal(
    CreateTicketFromMailInputSchema.safeParse({
      confirmSharedProject: false,
      projectId: '11111111-1111-4111-8111-111111111111',
      title: 'Follow up',
    }).success,
    true,
  )
  assert.equal(
    SendMailAttachmentToFinanceInputSchema.safeParse({
      attachmentIndex: 0,
      messageId: 'm-1',
    }).success,
    true,
  )
  assert.equal(
    MailCalendarRsvpInputSchema.safeParse({
      messageId: 'm-1',
      response: 'accept',
    }).success,
    true,
  )
  assert.equal(
    ShareMailToChannelInputSchema.safeParse({
      channelId: '11111111-1111-4111-8111-111111111111',
      note: 'FYI',
    }).success,
    true,
  )
})
