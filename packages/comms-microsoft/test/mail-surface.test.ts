import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canonicalMicrosoftDraftFingerprint,
  createMicrosoftDraft,
  deleteMicrosoftDraft,
  listMicrosoftFolders,
  listMicrosoftThreads,
  MicrosoftApiError,
  MicrosoftGraphClient,
  MicrosoftMailAttachmentLimitError,
  microsoftFolderIdFor,
  organiseMicrosoftThreads,
  readMicrosoftAttachment,
  readMicrosoftConversation,
  sendMicrosoftDraft,
  sendMicrosoftMail,
  updateMicrosoftDraft,
  type FetchLike,
  type MicrosoftMailComposeInput,
} from '../src/index.js'

const GRAPH = 'https://graph.microsoft.com/v1.0'
const MESSAGES = '/v1.0/me/messages'
const TOKEN = 'fixture-token'
const MAX_BYTES = 25 * 1024 * 1024

type Call = NonNullable<Parameters<FetchLike>[1]> & { url: URL }
type Answer = { status?: number; body?: unknown; bytes?: (limit: number) => Promise<Uint8Array> }
const fixture = (handler: (call: Call) => Answer) => {
  const calls: Call[] = []
  const fetch: FetchLike = async (url, init) => {
    const call = { url: new URL(url), ...init }
    calls.push(call)
    const answer = handler(call)
    const status = answer.status ?? 200
    return {
      status,
      ok: status >= 200 && status < 300,
      json: async () => {
        assert.ok(answer.body !== undefined, 'this response has no JSON body')
        return answer.body
      },
      text: async () => '',
      bytes: answer.bytes,
    }
  }
  return { calls, client: new MicrosoftGraphClient({ fetch, clientId: 'fixture-app' }) }
}

const recipient = (address: string, name?: string) => ({ emailAddress: { address, ...(name ? { name } : {}) } })
const sample = (id: string, thread: string, receivedDateTime = '2026-11-21T10:00:00Z') => ({
  id, conversationId: thread, receivedDateTime, isRead: true, parentFolderId: 'mailbox-inbox',
})
const json = (call: Call) => {
  assert.equal(typeof call.body, 'string')
  return JSON.parse(call.body as string) as Record<string, unknown>
}

test('lists paged folders, identifies localized roles by ID, and resolves mailbox aliases', async () => {
  const known: Record<string, string> = {
    inbox: 'mailbox-inbox', drafts: 'mailbox-drafts', sentitems: 'mailbox-sent',
    archive: 'mailbox-archive', deleteditems: 'mailbox-trash', junkemail: 'mailbox-junk',
  }
  const { client, calls } = fixture(({ url }) => {
    const name = url.pathname.split('/').at(-1)!
    if (name in known) return { body: { id: known[name] } }
    if (!url.searchParams.has('$skip')) {
      assert.equal(url.searchParams.get('$top'), '100')
      return { body: {
        value: [{ id: known.inbox, displayName: 'Příchozí', unreadItemCount: 3, totalItemCount: 9 }],
        '@odata.nextLink': GRAPH + '/me/mailFolders?$skip=1',
      } }
    }
    return { body: { value: [
      { id: known.sentitems, displayName: 'Odeslaná pošta', wellKnownName: 'sentitems', unreadItemCount: 0 },
      { id: known.junkemail, displayName: 'Nevyžádaná pošta' },
      { id: 'custom+/=', displayName: 'Archive' },
    ] } }
  })
  const folders = await listMicrosoftFolders(client, TOKEN)
  assert.deepEqual(folders.map(({ id, role }) => [id, role]), [
    [known.inbox, 'inbox'], [known.sentitems, 'sent'], [known.junkemail, 'junk'],
    ['custom+/=', 'custom'], ['flagged', 'flagged'],
  ])
  assert.deepEqual(folders[0], {
    id: known.inbox, name: 'Příchozí', role: 'inbox', unreadCount: 3, totalCount: 9, selectable: true,
  })
  assert.equal(await microsoftFolderIdFor(client, TOKEN, 'sent'), known.sentitems)
  assert.equal(await microsoftFolderIdFor(client, TOKEN, 'trash'), known.deleteditems)
  assert.equal(await microsoftFolderIdFor(client, TOKEN, 'spam'), known.junkemail)
  assert.equal(await microsoftFolderIdFor(client, TOKEN, 'drafts'), known.drafts)
  assert.equal(await microsoftFolderIdFor(client, TOKEN, 'custom+/='), 'custom+/=')
  assert.ok(calls.every(({ headers }) => headers?.authorization === 'Bearer ' + TOKEN))
})

test('groups search matches across Graph pages, orders by received time, and preserves cursor scope', async () => {
  const { client, calls } = fixture(({ url, headers }) => {
    assert.equal(url.pathname, MESSAGES)
    assert.equal(headers?.ConsistencyLevel, 'eventual')
    assert.equal(url.searchParams.has('$orderby'), false)
    assert.equal(url.searchParams.has('$filter'), false)
    if (url.searchParams.has('$skip')) return { body: { value: [
      { ...sample('b1', 'b', '2026-11-22T10:00:00Z'), subject: 'Newest' },
      { ...sample('a1', 'a'), isRead: false, hasAttachments: true, flag: { flagStatus: 'flagged' },
        toRecipients: [recipient('other@example.test')], categories: ['Follow up'] },
      sample('a1', 'a'),
    ] } }
    assert.equal(url.searchParams.get('$search'), '"project budget"')
    return { body: {
      value: [{ ...sample('a2', 'a', '2026-11-21T14:00:00Z'), from: recipient('owner@example.test', 'Owner'),
        subject: 'Budget', bodyPreview: '<style>p { color: blue }</style><p>Ready &amp; filed</p>' }],
      '@odata.nextLink': GRAPH + '/me/messages?$skip=1',
    } }
  })
  const query = { query: 'Project": Budget', pageSize: 1 }
  const first = await listMicrosoftThreads(client, TOKEN, query)
  assert.deepEqual(first.items.map((item) => item.id), ['b'])
  assert.ok(first.nextCursor)
  const second = await listMicrosoftThreads(client, TOKEN, { ...query, pageToken: first.nextCursor })
  assert.deepEqual(second.items, [{
    id: 'a', from: 'Owner <owner@example.test>', subject: 'Budget', snippet: 'Ready & filed',
    receivedAt: '2026-11-21T14:00:00.000Z', unread: true, flagged: true, hasAttachments: true,
    messageCount: 2, participants: ['owner@example.test', 'other@example.test'],
    labelIds: ['Follow up'], folder: 'mailbox-inbox',
  }])
  assert.equal(second.nextCursor, undefined)
  await assert.rejects(listMicrosoftThreads(client, TOKEN, { ...query, query: 'different', pageToken: first.nextCursor }), /Invalid mail page cursor/)
  assert.equal(calls.length, 4)
})

test('combines explicit folder, unread, attachments, date and recipient filters', async () => {
  const { client, calls } = fixture(({ url }) => {
    if (url.pathname.endsWith('/inbox')) return { body: { id: 'mail+/box' } }
    return { body: { value: [
      { ...sample('valid', 'valid'), isRead: false, hasAttachments: true,
        from: recipient("o'neil@example.test"), toRecipients: [recipient('bookings@example.test', 'Bookings')] },
      { ...sample('wrong', 'wrong'), isRead: false, hasAttachments: true,
        from: recipient('different@example.test'), toRecipients: [recipient('bookings@example.test', 'Bookings')] },
      { ...sample('old', 'old', '2026-11-01T09:00:00Z'), isRead: false, hasAttachments: true,
        from: recipient("o'neil@example.test"), toRecipients: [recipient('bookings@example.test', 'Bookings')] },
    ] } }
  })
  const result = await listMicrosoftThreads(client, TOKEN, {
    folder: 'inbox', unreadOnly: true, filter: 'files', from: "o'neil@example.test", to: 'Bookings',
    since: '2026-11-21', before: '2026-11-22',
  })
  assert.deepEqual(result.items.map((item) => item.id), ['valid'])
  assert.equal(calls[1]!.url.pathname, '/v1.0/me/mailFolders/mail%2B%2Fbox/messages')
  assert.equal(calls[1]!.url.searchParams.get('$filter'),
    'receivedDateTime ge 2026-11-21T00:00:00.000Z and receivedDateTime lt 2026-11-22T00:00:00.000Z'
    + ' and isRead eq false and hasAttachments eq true')
  assert.equal(calls[1]!.url.searchParams.get('$orderby'), 'receivedDateTime desc')
  await assert.rejects(listMicrosoftThreads(client, TOKEN, { since: '2026-11-21 or true' }), /Invalid mail search date/)
})

test('uses mailbox-wide collection for flagged and archive views with independent admission', async () => {
  const { client, calls } = fixture(({ url }) => ({
    body: url.pathname.endsWith('/archive') ? { id: 'opaque-archive' } : {
      value: [{ ...sample('a', 'a'), parentFolderId: 'opaque-archive' },
        { ...sample('b', 'b'), flag: { flagStatus: 'flagged' } }],
    },
  }))
  assert.deepEqual((await listMicrosoftThreads(client, TOKEN, { folder: 'flagged' })).items.map(({ id }) => id), ['b'])
  assert.deepEqual((await listMicrosoftThreads(client, TOKEN, { folder: 'archive' })).items.map(({ id }) => id), ['a'])
  assert.equal(calls[0]!.url.pathname, MESSAGES)
  assert.equal(calls[2]!.url.pathname, MESSAGES)
  assert.match(calls[2]!.url.searchParams.get('$filter') ?? '', /parentFolderId eq 'opaque-archive'/)
})

test('keeps a paged conversation together when new mail arrives between requests', async () => {
  let newMail = false
  const { client } = fixture(({ url }) => url.searchParams.has('$skip') ? { body: { value: [
    { ...sample('old', 'last'), isRead: false },
  ] } } : { body: {
    value: [
      ...(newMail ? [sample('new', 'new', '2026-11-23T10:00:00Z')] : []),
      sample('first', 'first', '2026-11-22T10:00:00Z'), sample('latest', 'last', '2026-11-21T11:00:00Z'),
    ],
    '@odata.nextLink': GRAPH + '/me/messages?$skip=1',
  } })
  const page = await listMicrosoftThreads(client, TOKEN, { pageSize: 1 })
  assert.deepEqual(page.items.map(({ id }) => id), ['first'])
  assert.ok(page.nextCursor)
  newMail = true
  const next = await listMicrosoftThreads(client, TOKEN, { pageSize: 1, pageToken: page.nextCursor })
  assert.deepEqual(next.items.map(({ id, messageCount, unread }) => ({ id, messageCount, unread })), [
    { id: 'last', messageCount: 2, unread: true },
  ])
  assert.equal(next.nextCursor, undefined)
})

test('refuses Graph continuations that leave the selected collection or loop', async () => {
  for (const next of ['https://elsewhere.example.test/v1.0/me/messages', GRAPH + '/me/drive/root']) {
    const { client, calls } = fixture(() => ({ body: { value: [], '@odata.nextLink': next } }))
    await assert.rejects(listMicrosoftThreads(client, TOKEN), /unsafe page URL|invalid mail continuation/)
    assert.equal(calls.length, 1)
  }
  const next = GRAPH + '/me/messages?$skip=1'
  const looping = fixture(() => ({ body: { value: [], '@odata.nextLink': next } }))
  await assert.rejects(listMicrosoftThreads(looping.client, TOKEN), /invalid mail continuation/)
  assert.equal(looping.calls.length, 2)
})

test('reads chronological HTML and text, suppresses active and remote content, and extracts an ICS invite', async () => {
  const threadId = "thread'part/?"
  const ics = [
    'BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:meeting-42',
    'SUMMARY:Long agenda', '  continued', 'DTSTART;TZID=Europe/Prague:20261121T100000',
    'DTEND:20261121T100000Z', 'LOCATION:Suite 1\\, Prague', 'ORGANIZER;CN="Boss: Office":mailto:boss@example.test',
    'ATTENDEE;PARTSTAT=ACCEPTED:mailto:guest@example.test', 'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n')
  const { client, calls } = fixture(({ url }) => {
    if (url.pathname.endsWith('/ics/$value')) {
      return { bytes: async (limit) => {
        assert.equal(limit, 256 * 1024)
        return Buffer.from(ics)
      } }
    }
    assert.equal(url.searchParams.get('$filter'), "conversationId eq 'thread''part/?'")
    assert.match(url.searchParams.get('$select') ?? '', /internetMessageHeaders/)
    assert.equal(url.searchParams.get('$expand'), 'attachments($select=id,name,contentType,size,isInline)')
    return { body: { value: [
      {
        ...sample('new+/=', threadId, '2026-11-21T12:00:00Z'),
        internetMessageId: '<new@example.test>',
        internetMessageHeaders: [{ name: 'In-Reply-To', value: '<previous@example.test>' }],
        toRecipients: [recipient('guest@example.test')],
        body: { contentType: 'HTML', content:
          '<html><head><meta http-equiv="refresh" content="0"></head>'
          + '<style>p { background-image:url(https://images.example.test/css); }</style>'
          + '<p onclick="ignored">Hello &amp; goodbye</p><script>ignoredScript()</script>'
          + '<iframe src="https://example.test">ignoredFrame</iframe><object>ignoredObject</object>'
          + '<img src="cid:logo@example.test"><img data-blocked-src="discard" src="//images.example.test/pixel">'
          + '<img srcset="https://images.example.test/twice 2x"><div style="background:url(https://images.example.test/bg)">OK</div>'
          + '</html>' },
        attachments: [
          { id: 'logo', name: 'logo.png', size: 5, contentType: 'image/png', contentId: '<logo@example.test>', isInline: true },
          { id: 'ics', name: 'meeting.ics', size: Buffer.byteLength(ics), contentType: 'text/calendar; charset=utf-8' },
        ],
      },
      { ...sample('old', threadId), body: { contentType: 'Text', content: 'A literal <note>.' } },
      sample('out-of-scope', 'other-thread'),
    ] } }
  })
  const result = await readMicrosoftConversation(client, TOKEN, { accountId: 'account', threadId })
  assert.deepEqual(result.messages.map(({ id }) => id), ['old', 'new+/='])
  assert.equal(result.earlierMessagesMayExist, false)
  assert.equal(result.messages[0]!.body, 'A literal <note>.')
  assert.equal(result.messages[0]!.bodyFormat, 'text')
  const message = result.messages[1]!
  assert.equal(message.inReplyTo, '<previous@example.test>')
  assert.equal(message.bodyFormat, 'html')
  assert.equal(message.blockedRemoteContent, true)
  assert.match(message.body, /<p>Hello &amp; goodbye<\/p>/)
  assert.match(message.body, /src="cid:logo@example.test"/)
  assert.match(message.body, /data-blocked-src="https:\/\/images.example.test\/pixel"/)
  assert.doesNotMatch(message.body, /onclick|script|ignored|srcset|<style|<meta|<iframe|<object|url\(/i)
  assert.deepEqual(message.calendarInvite, {
    uid: 'meeting-42', summary: 'Long agenda continued', startsAt: '2026-11-21T09:00:00.000Z',
    endsAt: '2026-11-21T10:00:00.000Z', location: 'Suite 1, Prague',
    organizer: 'boss@example.test', status: 'accepted', attendeeStatus: 'accepted', method: 'REQUEST',
  })
  const downloadBase = '/api/v1/comms/mail/accounts/microsoft/account/threads/' + encodeURIComponent(threadId)
    + '/messages/new%2B%2F%3D/attachments'
  assert.equal(message.downloadZipPath, downloadBase + '.zip')
  assert.deepEqual(message.attachments.map(({ index, filename, downloadPath, contentId }) =>
    [index, filename, downloadPath, contentId]), [
    [0, 'meeting.ics', downloadBase + '/0', undefined], [1, 'logo.png', downloadBase + '/1', 'logo@example.test'],
  ])
  assert.equal(calls.length, 2)
})

test('reads provider event message details through Graph and discovers selected inline metadata', async () => {
  const { client, calls } = fixture(({ url }) => {
    if (url.searchParams.get('$expand') === 'microsoft.graph.eventMessage/event') return { body: {
      meetingMessageType: 'meetingCancelled',
      event: { iCalUId: 'cal-id', start: { dateTime: '2026-11-21T10:00:00.0000000', timeZone: 'UTC' },
        end: { dateTime: '2026-11-21T11:00:00', timeZone: 'UTC' }, subject: 'Planning',
        location: { displayName: 'Office' }, organizer: recipient('organizer@example.test'),
        responseStatus: { response: 'tentativelyAccepted' } },
    } }
    if (url.pathname.endsWith('/attachments/inline')) return { body: { id: 'inline', contentId: 'inline-id' } }
    return { body: { value: [{ ...sample('invite', 'thread'), '@odata.type': '#microsoft.graph.eventMessageRequest',
      attachments: [{ id: 'inline', isInline: true, contentType: 'image/gif' }] }] } }
  })
  const { messages: [message] } = await readMicrosoftConversation(client, TOKEN, { accountId: 'a', threadId: 'thread' })
  assert.equal(message?.attachments[0]?.contentId, 'inline-id')
  assert.deepEqual(message?.calendarInvite, {
    uid: 'cal-id', summary: 'Planning', startsAt: '2026-11-21T10:00:00.000Z', endsAt: '2026-11-21T11:00:00.000Z',
    location: 'Office', organizer: 'organizer@example.test', status: 'tentative', attendeeStatus: 'tentative', method: 'CANCEL',
  })
  assert.equal(calls.length, 3)
})

test('reports a remote image in an embedded stylesheet even when no image element is present', async () => {
  const { client } = fixture(() => ({ body: { value: [{ ...sample('mail', 'thread'), body: {
    contentType: 'HTML',
    content: '<head><style>p { background: url("//images.example.test/pixel") }</style></head><p>Hello</p>',
  } }] } }))
  const { messages: [message] } = await readMicrosoftConversation(client, TOKEN, { accountId: 'a', threadId: 'thread' })
  assert.equal(message?.blockedRemoteContent, true)
  assert.equal(message?.body, '<p>Hello</p>')
})

test('uses the same attachment index order as reading the conversation and enforces the metadata cap before download', async () => {
  const { client, calls } = fixture(({ url }) => {
    if (url.pathname.endsWith('/a/$value')) return { bytes: async (limit) => {
      assert.equal(limit, MAX_BYTES)
      return Buffer.from([0, 255, 16])
    } }
    return { body: { value: [
      { id: 'z', name: 'large.txt', size: MAX_BYTES + 1 },
      { id: 'a', name: 'small.bin', size: 3, contentType: 'application/octet-stream' },
    ] } }
  })
  assert.deepEqual(await readMicrosoftAttachment(client, TOKEN, { messageId: 'id/+', attachmentIndex: 0 }), {
    filename: 'small.bin', contentType: 'application/octet-stream', content: Buffer.from([0, 255, 16]),
  })
  assert.equal(calls[1]!.url.pathname, MESSAGES + '/id%2F%2B/attachments/a/$value')
  await assert.rejects(readMicrosoftAttachment(client, TOKEN, { messageId: 'id/+', attachmentIndex: 1 }),
    MicrosoftMailAttachmentLimitError)
  await assert.rejects(readMicrosoftAttachment(client, TOKEN, { messageId: 'id/+', attachmentIndex: 100 }), /Invalid mail attachment index/)
  assert.equal(calls.length, 3)
})

test('checks actual binary and base64 lengths independently of attachment metadata', async () => {
  const local = (contentBytes: string) => fixture(() => ({ body: { value: [{ id: 'a', size: 1, contentBytes }] } }))
  const small = local('AAI=')
  assert.deepEqual((await readMicrosoftAttachment(small.client, TOKEN, { messageId: 'id', attachmentIndex: 0 })).content,
    Buffer.from([0, 2]))
  const invalid = local('a =+')
  await assert.rejects(readMicrosoftAttachment(invalid.client, TOKEN, { messageId: 'id', attachmentIndex: 0 }), /invalid attachment content/)
  const large = local('A'.repeat(Math.ceil(MAX_BYTES / 3) * 4))
  await assert.rejects(readMicrosoftAttachment(large.client, TOKEN, { messageId: 'id', attachmentIndex: 0 }),
    MicrosoftMailAttachmentLimitError)
  assert.equal(large.calls.length, 1)
  const binary = fixture(({ url }) => url.pathname.endsWith('/$value')
    ? { bytes: async () => new Uint8Array(MAX_BYTES + 1) }
    : { body: { value: [{ id: 'a', size: 1 }] } })
  await assert.rejects(readMicrosoftAttachment(binary.client, TOKEN, { messageId: 'id', attachmentIndex: 0 }),
    MicrosoftMailAttachmentLimitError)
})

test('applies Graph message patches and category deltas to the selected conversation', async () => {
  const cases = [
    ['mark_read', { isRead: true }], ['mark_unread', { isRead: false }],
    ['flag', { flag: { flagStatus: 'flagged' } }], ['unflag', { flag: { flagStatus: 'notFlagged' } }],
    ['labels', { categories: ['Keep', 'New'] }],
  ] as const
  for (const [action, expected] of cases) {
    const thread = "thread'42"
    const { client, calls } = fixture(({ url, method }) => {
      if (method === 'PATCH') return { status: 204 }
      assert.equal(url.searchParams.get('$filter'), "conversationId eq 'thread''42'")
      return { body: { value: [{
        ...sample('selected', thread), isRead: action === 'mark_unread',
        flag: { flagStatus: action === 'unflag' ? 'flagged' : 'notFlagged' }, categories: ['Keep', 'Remove'],
      }, sample('unrelated', 'unrelated')] } }
    })
    const updated = await organiseMicrosoftThreads(client, TOKEN, {
      threadIds: [thread], action, folder: 'folder-id', addLabelIds: ['New', 'keep'], removeLabelIds: ['remove'],
    })
    assert.deepEqual(updated, { updatedCount: 1, threadIds: [thread] })
    assert.equal(calls[0]!.url.pathname, '/v1.0/me/mailFolders/folder-id/messages')
    assert.equal(calls[1]!.url.pathname, MESSAGES + '/selected')
    assert.deepEqual(json(calls[1]!), expected)
  }
})

test('archives, trashes and moves using the resolved IDs and skips messages already there', async () => {
  for (const [action, known, target] of [
    ['archive', 'archive', 'archive-id'], ['trash', 'deleteditems', 'trash-id'], ['move', '', 'destination-id'],
  ] as const) {
    const { client, calls } = fixture(({ url, method }) => {
      if (known && url.pathname.endsWith('/' + known)) return { body: { id: target } }
      if (method === 'POST') return { status: 201, body: { id: 'm' } }
      return { body: { value: [sample('m', 'thread'), { ...sample('already', 'thread'), parentFolderId: target }] } }
    })
    assert.deepEqual(await organiseMicrosoftThreads(client, TOKEN, {
      action, targetFolder: action === 'move' ? target : undefined, threadIds: ['thread'],
    }), { updatedCount: 1, threadIds: ['thread'] })
    assert.equal(calls.at(-1)!.url.pathname, MESSAGES + '/m/move')
    assert.deepEqual(json(calls.at(-1)!), { destinationId: target })
  }
})

const draftInput: MicrosoftMailComposeInput = {
  to: ['A@Example.test'], cc: ['cc@example.test'], bcc: ['bcc@example.test'],
  subject: 'An update', body: '<p>Read this <img src="cid:logo"></p>', bodyFormat: 'rich',
}
const draftAnswer = { status: 201, body: { id: 'draft', conversationId: 'conversation', isDraft: true } }

test('creates a rich draft with inline bytes and sends using immutable Outlook IDs', async () => {
  const { client, calls } = fixture(({ url }) => {
    if (url.pathname.endsWith('/send')) return { status: 202 }
    if (url.pathname.endsWith('/attachments')) return { status: 201, body: { id: 'file' } }
    return draftAnswer
  })
  const sent = await sendMicrosoftMail(client, TOKEN, { ...draftInput, attachments: [
    { filename: 'logo.png', mimeType: 'image/png', content: Buffer.from([0, 255]), contentId: 'logo' },
  ] })
  assert.deepEqual(sent, { providerMessageId: 'draft', providerThreadId: 'conversation' })
  assert.deepEqual(calls.map(({ url, method }) => [method, url.pathname]), [
    ['POST', MESSAGES], ['POST', MESSAGES + '/draft/attachments'], ['POST', MESSAGES + '/draft/send'],
  ])
  assert.deepEqual(json(calls[0]!), {
    subject: draftInput.subject, body: { contentType: 'HTML', content: draftInput.body },
    toRecipients: [recipient('a@example.test')], ccRecipients: [recipient('cc@example.test')], bccRecipients: [recipient('bcc@example.test')],
  })
  assert.deepEqual(json(calls[1]!), {
    '@odata.type': '#microsoft.graph.fileAttachment', name: 'logo.png', contentType: 'image/png',
    contentId: 'logo', isInline: true, contentBytes: 'AP8=',
  })
  assert.ok(calls.every(({ headers }) => headers?.Prefer === 'IdType="ImmutableId"'))
})

test('creates and updates a reply-all draft by resolving the original RFC Message-ID', async () => {
  const { client, calls } = fixture(({ url, method }) => {
    if (url.pathname.endsWith('/createReplyAll')) return draftAnswer
    if (method === 'PATCH') return { body: draftAnswer.body }
    return { body: { value: [
      { ...sample('original', 'conversation'), internetMessageId: "<original'@example.test>" },
      { ...sample('different', 'private'), internetMessageId: "<original'@example.test>" },
    ] } }
  })
  const result = await createMicrosoftDraft(client, TOKEN, {
    ...draftInput, providerThreadId: 'conversation', inReplyTo: "<original'@example.test>", replyAll: true,
    bodyFormat: 'plain', body: 'A plain reply',
  })
  assert.deepEqual(result, { id: 'draft', messageId: 'draft', threadId: 'conversation' })
  assert.match(calls[0]!.url.searchParams.get('$filter') ?? '', /internetMessageId eq '<original''@example.test>'/)
  assert.equal(calls[1]!.url.pathname, MESSAGES + '/original/createReplyAll')
  assert.equal(calls[2]!.method, 'PATCH')
  assert.deepEqual(json(calls[2]!).body, { contentType: 'Text', content: 'A plain reply' })
})

test('updates draft attachments by replacing the snapshot and deletes only through the drafts folder', async () => {
  const { client, calls } = fixture(({ url, method }) => {
    if (method === 'DELETE') return { status: 204 }
    if (method === 'POST') return { status: 201, body: { id: 'replacement' } }
    if (url.pathname.endsWith('/attachments')) return { body: { value: [{ id: 'earlier' }] } }
    return { body: draftAnswer.body }
  })
  const draftFolderPath = '/v1.0/me/mailFolders/drafts/messages/draft'
  await updateMicrosoftDraft(client, TOKEN, 'draft', { ...draftInput, attachments: [
    { filename: 'note.txt', mimeType: 'text/plain', content: Buffer.from('new') },
  ] })
  await sendMicrosoftDraft(client, TOKEN, 'draft')
  await deleteMicrosoftDraft(client, TOKEN, 'draft')
  assert.deepEqual(calls.map(({ url, method }) => [method ?? 'GET', url.pathname]), [
    ['GET', draftFolderPath], ['GET', MESSAGES + '/draft/attachments'],
    ['POST', MESSAGES + '/draft/attachments'], ['PATCH', draftFolderPath],
    ['DELETE', MESSAGES + '/draft/attachments/earlier'], ['POST', MESSAGES + '/draft/send'], ['DELETE', draftFolderPath],
  ])
})

test('uploads a large inline attachment in consecutive unauthenticated binary ranges before sending', async () => {
  const upload = 'https://outlook.office.com/api/v2.0/AttachmentSessions(test)?authtoken=fixture'
  const content = Buffer.alloc(3 * 1024 * 1024 + 8, 42)
  content[content.length - 1] = 254
  const { client, calls } = fixture(({ url, headers, method, body }) => {
    if (url.origin === 'https://outlook.office.com') {
      assert.equal(method, 'PUT')
      assert.equal(headers?.authorization, undefined)
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(headers?.['content-range'] ?? '')
      assert.ok(match)
      const start = Number(match[1])
      const end = Number(match[2])
      assert.equal(Number(match[3]), content.length)
      assert.equal(headers?.['content-length'], String(end + 1 - start))
      assert.ok(body instanceof ArrayBuffer)
      assert.deepEqual(Buffer.from(body), content.subarray(start, end + 1))
      return end + 1 === content.length ? { status: 201 } : { body: { nextExpectedRanges: [String(end + 1)] } }
    }
    if (url.pathname.endsWith('/createUploadSession')) return { status: 201, body: { uploadUrl: upload } }
    if (url.pathname.endsWith('/send')) return { status: 202 }
    return draftAnswer
  })
  await sendMicrosoftMail(client, TOKEN, { ...draftInput, attachments: [
    { filename: 'logo.png', mimeType: 'image/png', contentId: 'logo', isInline: true, content },
  ] })
  assert.deepEqual(json(calls[1]!).AttachmentItem, {
    name: 'logo.png', contentType: 'image/png', contentId: 'logo', isInline: true, attachmentType: 'file', size: content.length,
  })
  assert.deepEqual(calls.slice(2, -1).map(({ headers }) => headers?.['content-range']), [
    'bytes 0-1310719/3145736', 'bytes 1310720-2621439/3145736', 'bytes 2621440-3145735/3145736',
  ])
  assert.equal(calls.at(-1)!.url.pathname, MESSAGES + '/draft/send')
})

test('refuses oversized or untrusted uploads and preserves the draft on ambiguous send errors', async () => {
  const over = fixture(() => { throw new Error('unexpected remote call') })
  await assert.rejects(createMicrosoftDraft(over.client, TOKEN, { ...draftInput, attachments: [
    { filename: 'too-big', mimeType: 'application/octet-stream', content: Buffer.alloc(MAX_BYTES + 1) },
  ] }), MicrosoftMailAttachmentLimitError)
  const unsafe = fixture(({ url, method }) => {
    if (method === 'DELETE') return { status: 204 }
    if (url.pathname.endsWith('/createUploadSession')) return { status: 201,
      body: { uploadUrl: 'https://uploads.example.test/file' } }
    return draftAnswer
  })
  await assert.rejects(sendMicrosoftMail(unsafe.client, TOKEN, { ...draftInput, attachments: [
    { filename: 'large', mimeType: 'application/octet-stream', content: Buffer.alloc(3 * 1024 * 1024 + 1) },
  ] }), /unsafe attachment upload URL/)
  assert.ok(unsafe.calls.every(({ url }) => url.hostname === 'graph.microsoft.com'))
  assert.equal(unsafe.calls.at(-1)!.method, 'DELETE')
  const ambiguous = fixture(({ url }) => url.pathname.endsWith('/send') ? { status: 503, body: {} } : draftAnswer)
  await assert.rejects(sendMicrosoftMail(ambiguous.client, TOKEN, draftInput),
    (error: unknown) => error instanceof MicrosoftApiError && error.status === 503)
  assert.deepEqual(ambiguous.calls.map(({ method }) => method), ['POST', 'POST'])
})

test('fingerprints normalized recipient sets and binds body format, threading and actual attachment bytes', () => {
  const files = [{ filename: 'x', mimeType: 'text/plain', content: Buffer.from('a') }]
  const base = { ...draftInput, to: ['a@example.test', 'B@example.test'], attachments: files, inReplyTo: '<ref@example.test>' }
  const first = canonicalMicrosoftDraftFingerprint(base)
  assert.equal(first, canonicalMicrosoftDraftFingerprint({ ...base, to: [' b@example.test ', 'A@example.test'],
    inReplyTo: 'ref@example.test' }))
  for (const changed of [
    { bodyFormat: 'plain' } as const, { providerThreadId: 'a' }, { bcc: [] }, { replyAll: true },
    { attachments: [{ ...files[0]!, content: Buffer.from('b') }] },
  ]) assert.notEqual(first, canonicalMicrosoftDraftFingerprint({ ...base, ...changed }))
})

test('listMicrosoftThreads combines flaggedOnly and hasAttachments in Graph $filter', async () => {
  const filters: Array<string | null> = []
  const { client } = fixture(({ url }) => {
    filters.push(url.searchParams.get('$filter'))
    return { body: { value: [] } }
  })
  await listMicrosoftThreads(client, TOKEN, { flaggedOnly: true })
  await listMicrosoftThreads(client, TOKEN, { hasAttachments: true })
  await listMicrosoftThreads(client, TOKEN, { flaggedOnly: true, hasAttachments: true })
  assert.equal(filters[0], "receivedDateTime ge 1601-01-01T00:00:00Z and flag/flagStatus eq 'flagged'")
  assert.equal(filters[1], 'receivedDateTime ge 1601-01-01T00:00:00Z and hasAttachments eq true')
  assert.equal(
    filters[2],
    "receivedDateTime ge 1601-01-01T00:00:00Z and flag/flagStatus eq 'flagged' and hasAttachments eq true",
  )
})
