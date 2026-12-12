import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildComposeDraftSeed, inverseOrganiseAction } from './mail/mailComposeHelpers'
import {
  buildSandboxedEmailHtml, estimateEmailHtmlHeight, hasRemoteImagesInHtml, splitPlainTextQuotes,
} from './mail/mailHtmlDocument'
import {
  buildMailAccountPath, buildMailComposePath, buildMailThreadPath, canonicalizeInboxAddress, parseInboxRoute,
} from './mail/mailRoutes'
import { mailText } from './mail/mailStrings'
import {
  EMPTY_MAIL_SEARCH, isValidEmailRecipient, parseSearchTokens, splitMailSender,
  type ConnectedMailAccountRecord, type ConnectedMailConversation,
} from './mail/mailTypes'

test('inbox route parser covers /channels/inbox/* and redirects legacy paths', () => {
  assert.equal(canonicalizeInboxAddress('/threads?unread=true'), '/channels/inbox/threads?unread=true')
  assert.equal(canonicalizeInboxAddress('/unread-messages'), '/channels/inbox/unread')
  assert.equal(canonicalizeInboxAddress('/mail'), '/channels/inbox/all')
  assert.equal(
    canonicalizeInboxAddress('/mail/gmail/acc-1?folder=Sent'),
    '/channels/inbox/mail/gmail/acc-1?folder=Sent',
  )
  const compose = new URL(canonicalizeInboxAddress('/mail/compose?to=a%2Btag@b.com'), 'https://nessie.test')
  assert.equal(compose.pathname, '/channels/inbox/compose')
  assert.equal(compose.searchParams.get('to'), 'a+tag@b.com')

  const all = parseInboxRoute('/channels/inbox/all?filter=files&query=invoice')
  assert.deepEqual(all, {
    kind: 'mail',
    scope: 'all',
    source: undefined,
    accountId: undefined,
    folder: undefined,
    threadId: undefined,
    filter: 'files',
    search: { query: 'invoice', from: '', to: '', subject: '', since: '' },
  })

  const acct = parseInboxRoute('/channels/inbox/mail/microsoft/ms-1?folder=Archive&filter=flagged')
  assert.equal(acct?.kind, 'mail')
  if (acct?.kind === 'mail') {
    assert.equal(acct.source, 'microsoft')
    assert.equal(acct.accountId, 'ms-1')
    assert.equal(acct.folder, 'Archive')
    assert.equal(acct.filter, 'flagged')
  }

  const thread = parseInboxRoute('/channels/inbox/mail/mailbox/mb-1/threads/thr-9?folder=INBOX')
  assert.equal(thread?.kind, 'mail')
  if (thread?.kind === 'mail') {
    assert.equal(thread.threadId, 'thr-9')
    assert.equal(thread.folder, 'INBOX')
  }

  const projUnread = parseInboxRoute('/channels/inbox/projects/proj-42')
  assert.deepEqual(projUnread, {
    kind: 'unread',
    triageScope: 'project',
    projectId: 'proj-42',
    focusedChannelId: undefined,
  })

  assert.equal(parseInboxRoute('/channels/inbox/direct')?.kind, 'unread')
  assert.equal(parseInboxRoute('/channels/inbox/shared')?.kind, 'unread')
  assert.equal(parseInboxRoute('/channels/inbox/compose?mode=new')?.kind, 'compose')
  assert.equal(buildMailAccountPath('gmail', 'g1', 'Sent'), '/channels/inbox/mail/gmail/g1?folder=Sent')
  assert.equal(buildMailThreadPath('gmail', 'g1', 't1'), '/channels/inbox/mail/gmail/g1/threads/t1')
  assert.equal(buildMailComposePath({ source: 'gmail', accountId: 'g1', mode: 'reply' }),
    '/channels/inbox/mail/gmail/g1/compose?mode=reply')
  assert.equal(buildMailComposePath(), '/channels/inbox/mail/compose')
  assert.equal(parseInboxRoute('/channels/inbox/mail/compose')?.kind, 'compose')
  assert.equal(parseInboxRoute('/channels/inbox/mail/gmail/g1/thr-9')?.kind, 'mail')
  assert.equal(parseInboxRoute('/channels/inbox/mail/gmail/g1/compose?mode=reply_all')?.kind, 'compose')
  const modeAll = parseInboxRoute('/channels/inbox/mail/gmail/g1/compose?replyAll=1')
  assert.equal(modeAll?.kind === 'compose' ? modeAll.mode : undefined, 'replyAll')
  assert.equal(parseInboxRoute('/channels/inbox/mail/gmail/g1/compose?agentCard=card-1'), null)
  assert.equal(parseInboxRoute('/channels/inbox/unread?channelId=ch-1'), null)
})

test('mail localization covers all 8 mobile locales with exact labels and zero forbidden terms', () => {
  const locales = ['cs', 'de', 'en', 'en-GB', 'en-US', 'es', 'fr', 'it']
  for (const language of locales) {
    const shareLabel = mailText({ language }, 'Share in Channel')
    const attachLabel = mailText({ language }, 'Attach from Nessie Documents')
    assert.ok(shareLabel.length > 0)
    assert.ok(attachLabel.length > 0)
    assert.equal(/executor/i.test(shareLabel), false)
    assert.equal(/executor/i.test(attachLabel), false)
  }
  assert.equal(mailText({ language: 'en-GB' }, 'Share in Channel'), 'Share in Channel')
  assert.equal(mailText({ language: 'en-GB' }, 'Attach from Nessie Documents'), 'Attach from Nessie Documents')
  assert.equal(mailText({ language: 'cs' }, 'Sending in %llds…', 12), 'Odesílání za 12 s…')
})

test('sandboxed email html blocks scripts and remote images until enabled', () => {
  const raw = '<p>Hello</p><script>alert(1)</script><img src="https://tracker.example/pixel.png">'
  assert.equal(hasRemoteImagesInHtml(raw), true)

  const blocked = buildSandboxedEmailHtml(raw, { loadRemoteImages: false, darkPaper: false })
  assert.equal(/<script/i.test(blocked), false)
  assert.equal(blocked.includes('https://tracker.example/pixel.png'), false)
  assert.equal(blocked.includes('img-src data:'), true)
  assert.equal(blocked.includes("script-src 'none'"), true)

  const allowed = buildSandboxedEmailHtml(raw, { loadRemoteImages: true, darkPaper: true })
  assert.equal(allowed.includes('https://tracker.example/pixel.png'), true)
  assert.equal(allowed.includes('img-src https: http: data:'), true)
  assert.ok(estimateEmailHtmlHeight(raw) >= 160)

  const split = splitPlainTextQuotes('Reply body\n\nOn Mon, Alice wrote:\n> old text\n> line 2')
  assert.equal(split.mainText, 'Reply body')
  assert.ok(split.quotedText.startsWith('On Mon'))
})

test('mail sender splitting, recipient validation, search tokens, and compose seeds behave cleanly', () => {
  assert.deepEqual(splitMailSender('"Ondřej" <ondrej@example.com>'), {
    address: 'ondrej@example.com',
    name: 'Ondřej',
  })
  assert.equal(isValidEmailRecipient('alice@example.com'), true)
  assert.equal(isValidEmailRecipient('bad\n@example.com'), false)

  const parsed = parseSearchTokens('from:alice@example.com since:2026-12-01 invoice', EMPTY_MAIL_SEARCH)
  assert.deepEqual(parsed, {
    query: 'invoice',
    from: 'alice@example.com',
    to: '',
    subject: '',
    since: '2026-12-01',
  })

  const accounts: ConnectedMailAccountRecord[] = [{
    id: 'acc-1',
    source: 'gmail',
    label: 'Work',
    address: 'me@example.com',
    scope: 'personal',
    status: 'active',
    canRead: true,
    canCompose: true,
    canSend: true,
  }]
  const conversation: ConnectedMailConversation = {
    id: 'thr-1',
    earlierMessagesMayExist: false,
    messages: [{
      id: 'msg-1',
      messageId: '<msg-1@example.com>',
      threadId: 'thr-1',
      from: 'Alice <alice@example.com>',
      to: ['me@example.com', 'bob@example.com'],
      cc: ['carol@example.com'],
      subject: 'Contract',
      receivedAt: '2026-12-07T10:00:00Z',
      body: 'Please see attached.',
      bodyFormat: 'text',
      blockedRemoteContent: false,
      inReplyTo: null,
      attachments: [{
        index: 0,
        filename: 'contract.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1024,
      }],
    }],
  }

  const replyAll = buildComposeDraftSeed({
    mode: 'replyAll',
    accounts,
    preferredSource: 'gmail',
    preferredAccountId: 'acc-1',
    conversation,
  })
  assert.deepEqual(replyAll.to, ['alice@example.com', 'bob@example.com'])
  assert.deepEqual(replyAll.cc, ['carol@example.com'])
  assert.equal(replyAll.subject, 'Re: Contract')

  const fwd = buildComposeDraftSeed({
    mode: 'forward',
    accounts,
    preferredSource: 'gmail',
    preferredAccountId: 'acc-1',
    conversation,
  })
  assert.equal(fwd.forwardedAttachments.length, 1)
  assert.equal(fwd.forwardedAttachments[0]?.attachmentIndex, 0)
  assert.deepEqual(inverseOrganiseAction('archive', 'Sent'), { action: 'move', targetFolder: 'Sent' })
})
