import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'

import {
  listConnectedMailAccounts,
  listConnectedMailThreads,
  readConnectedMailConversation,
  type ConnectedMailDeps,
} from '../src/connected-mail.js'
import { listConnectedMailFolders, organiseConnectedMailThreads } from '../src/connected-mail-organise.js'
import { listUnifiedConnectedMailThreads } from '../src/connected-mail-unified.js'
import { composeDraftForUser, sendDraftForUser } from '../src/gmail-drafts.js'
import { dispatchHeldMailboxSend, sweepDueMailboxSends, undoHeldMailboxSend } from '../src/mailbox-held-sends.js'
import { sendConnectedMailboxMail } from '../src/mailbox-send-actions.js'
import {
  composeMicrosoftDraftForUser,
  dispatchClaimedMicrosoftDraft,
  sendMicrosoftDraftForUser,
  undoHeldMicrosoftSend,
} from '../src/microsoft-drafts.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const KEY = 'channels-inbox-wave1-isolated-test-key'
const MICROSOFT_SCOPES = ['Mail.ReadWrite', 'Mail.Send']
const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.modify',
]
/** Far in the past, so a sweep run "then" can only ever claim this file's own rows. */
const LONG_AGO = new Date('2001-01-01T00:00:00.000Z')

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `mail-wave1-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { displayName: 'Owner', email: `${randomUUID()}@example.test` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Mail' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Mail team' } })
  await prisma.organizationMember.create({ data: {
    organizationId: organization.id, userId: user.id, role: 'member',
  } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'member' } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const actor = { organizationId: organization.id, teamId: team.id, userId: user.id }
  const comms = (provider: 'google' | 'microsoft', status: 'active' | 'needs_reauthorization' = 'active') => {
    const address = `${provider}-${randomUUID()}@example.test`
    const scopes = provider === 'google' ? GMAIL_SCOPES : MICROSOFT_SCOPES
    return prisma.commsConnection.create({ data: {
      organizationId: organization.id, teamId: team.id, ownerUserId: user.id, provider, status,
      externalTenantId: randomUUID(), externalUserId: address, grantedScopes: scopes,
      credential: { create: {
        accessTokenCiphertext: sealSecret(KEY, 'access-token', 'comms.credential'), scopeHash: 'test',
      } },
    } })
  }
  const mailbox = () => prisma.mailboxConnection.create({ data: {
    organizationId: organization.id, ownerUserId: user.id, createdByUserId: user.id,
    address: `smtp-${randomUUID()}@example.test`, label: 'Work', username: 'mail-user',
    imapHost: 'mail.example.test', imapPort: 993, smtpHost: 'mail.example.test', smtpPort: 465,
    smtpSecurity: 'tls',
    credential: { create: {
      secretCiphertext: sealSecret(KEY, 'password', AT_REST_SECRET_PURPOSE.mailboxCredential),
    } },
  } })
  return { prisma, actor, comms, mailbox }
}

const respond = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body),
})

type Call = { method: string; path: string; body?: string }

const graphMessage = (id: string, conversationId: string, receivedDateTime: string) => ({
  id, conversationId, receivedDateTime, subject: `Subject ${conversationId}`, bodyPreview: 'Preview',
  body: { contentType: 'text', content: 'Body' },
  from: { emailAddress: { address: 'sender@example.test', name: 'Sender' } },
  toRecipients: [{ emailAddress: { address: 'me@example.test' } }],
  isRead: false, flag: { flagStatus: 'flagged' }, hasAttachments: false, parentFolderId: 'F-inbox',
  categories: ['Blue'],
})

const INBOX = [
  graphMessage('m3', 'c3', '2026-03-03T10:00:00Z'),
  graphMessage('m2', 'c2', '2026-03-02T10:00:00Z'),
  graphMessage('m1', 'c1', '2026-03-01T10:00:00Z'),
]

/** A small Outlook: three inbox conversations and one draft that can be written and sent. */
const graph = (calls: Call[] = []) => {
  const draft = { subject: '', body: { contentType: 'Text', content: '' }, toRecipients: [] as unknown[], sent: false }
  return {
    draft,
    handle(url: string, method: string, body?: string) {
      const parsed = new URL(url)
      const path = decodeURIComponent(parsed.pathname.replace('/v1.0/me', ''))
      calls.push({ method, path, body })
      if (path === '/mailFolders') {
        return respond({ value: [{ id: 'F-inbox', displayName: 'Inbox', unreadItemCount: 2, wellKnownName: 'inbox' }] })
      }
      const known = /^\/mailFolders\/(inbox|drafts|sentitems|archive|deleteditems|junkemail)$/.exec(path)
      if (known) return respond({ id: `F-${known[1]}` })
      if (path === '/mailFolders/F-inbox/messages') return respond({ value: INBOX })
      if (path === '/messages' && method === 'GET') {
        const filter = parsed.searchParams.get('$filter') ?? ''
        return respond({
          value: filter.includes('conversationId')
            ? INBOX.filter((message) => filter.includes(`'${message.conversationId}'`))
            : INBOX,
        })
      }
      if (path === '/messages' && method === 'POST') {
        Object.assign(draft, JSON.parse(body!))
        return respond({ id: 'draft-1', conversationId: 'c-draft' }, 201)
      }
      if (path === '/messages/draft-1') return respond({ ...draft, isDraft: !draft.sent, conversationId: 'c-draft' })
      if (path === '/messages/draft-1/attachments') return respond({ value: [] })
      if (path === '/messages/draft-1/send') { draft.sent = true; return respond(undefined, 202) }
      if (method === 'PATCH') return respond({})
      return respond({ error: { code: 'ErrorItemNotFound' } }, 404)
    },
  }
}

const deps = (handler: (url: string, method: string, body?: string) => unknown): ConnectedMailDeps => ({
  encryptionSecret: KEY,
  fetchImpl: (async (url: string, init?: { method?: string; body?: string }) =>
    handler(url, init?.method ?? 'GET', init?.body)) as never,
})

dbTest('Microsoft 365: accounts, threads, a conversation, folders and organising', async (t) => {
  const f = await fixture(t)
  const account = await f.comms('microsoft')
  const calls: Call[] = []
  const server = graph(calls)
  const outlook = deps((url, method, body) => server.handle(url, method, body))
  const ref = { source: 'microsoft' as const, accountId: account.id }

  const [listed] = await listConnectedMailAccounts(f.prisma, f.actor)
  assert.deepEqual(
    [listed?.source, listed?.providerLabel, listed?.scope, listed?.canRead, listed?.canCompose, listed?.canSend],
    ['microsoft', 'Microsoft 365', 'personal', true, true, true],
  )
  const page = await listConnectedMailThreads(f.prisma, f.actor, {
    ...ref, folder: 'inbox', pageSize: 25, filter: 'flagged', before: '2026-04-01',
  }, outlook)
  assert.deepEqual(page.items.map((item) => item.id), ['c3', 'c2', 'c1'])
  assert.deepEqual([page.items[0]!.flagged, page.items[0]!.labelIds, page.items[0]!.folder], [true, ['Blue'], 'inbox'])

  const conversation = await readConnectedMailConversation(f.prisma, f.actor, { ...ref, threadId: 'c1' }, outlook)
  assert.deepEqual(conversation.messages.map((message) => message.id), ['m1'])
  const folders = await listConnectedMailFolders(f.prisma, f.actor, ref, outlook)
  assert.equal(folders.find((folder) => folder.id === 'F-inbox')?.role, 'inbox')

  const organised = await organiseConnectedMailThreads(f.prisma, f.actor, {
    ...ref, threadIds: ['c1'], action: 'mark_read',
  }, outlook)
  assert.deepEqual(organised, { updatedCount: 1, threadIds: ['c1'] })
  assert.deepEqual(calls.filter((call) => call.method === 'PATCH').map((call) => [call.path, call.body]),
    [['/messages/m1', '{"isRead":true}']])

  const extPage = await listConnectedMailThreads(f.prisma, f.actor, { ...ref, pageSize: 25 }, {
    ...outlook, externalMailRead: { signal: new AbortController().signal },
  })
  assert.deepEqual(extPage.items.map((item) => item.id), ['c3', 'c2', 'c1'])
  const subjectPage = await listConnectedMailThreads(
    f.prisma, f.actor, { ...ref, pageSize: 25, subject: 'c1' }, outlook,
  )
  assert.deepEqual(subjectPage.items.map((item) => item.id), ['c1'])
  const writeOnly = await f.prisma.commsConnection.create({ data: {
    organizationId: f.actor.organizationId, teamId: f.actor.teamId, ownerUserId: f.actor.userId,
    provider: 'microsoft', status: 'active', externalTenantId: randomUUID(),
    externalUserId: `write-only-${randomUUID()}@example.test`, grantedScopes: ['Mail.ReadWrite'],
  } })
  const writeOnlyAccount = (await listConnectedMailAccounts(f.prisma, f.actor))
    .find((entry) => entry.id === writeOnly.id)
  assert.deepEqual(
    [writeOnlyAccount?.canRead, writeOnlyAccount?.canCompose, writeOnlyAccount?.canSend],
    [true, true, false],
  )
  await assert.rejects(listConnectedMailThreads(f.prisma, { ...f.actor, userId: randomUUID() },
    { ...ref, pageSize: 25 }, outlook), { code: 'NOT_FOUND' })
})

dbTest('All Inboxes pages across accounts and isolates a slow, a broken and a signed-out one', async (t) => {
  const f = await fixture(t)
  const healthy = await f.comms('microsoft')
  const signedOut = await f.comms('microsoft', 'needs_reauthorization')
  const gmail = await f.comms('google')
  const server = graph()
  let gmailMode: 'broken' | 'hung' = 'broken'
  const mail = { ...deps((url, method, body) => {
    if (url.startsWith('https://graph.microsoft.com/')) return server.handle(url, method, body)
    if (gmailMode === 'hung') return new Promise(() => undefined)
    return respond({ error: { message: 'down' } }, 500)
  }), unifiedAccountTimeoutMs: 500 }

  const first = await listUnifiedConnectedMailThreads(f.prisma, f.actor, { pageSize: 2 }, mail)
  assert.deepEqual(first.items.map((item) => item.id), ['c3', 'c2'])
  assert.deepEqual(first.items[0]!.accountRef, {
    accountId: healthy.id, source: 'microsoft', label: healthy.externalUserId,
    address: healthy.externalUserId, scope: 'personal',
  })
  assert.deepEqual(first.degraded.map((entry) => [entry.accountId, entry.reason]).sort(),
    [[gmail.id, 'unavailable'], [signedOut.id, 'needs_reauthorization']].sort())

  gmailMode = 'hung'
  const second = await listUnifiedConnectedMailThreads(
    f.prisma, f.actor, { pageSize: 2, cursor: first.nextCursor }, mail,
  )
  assert.deepEqual(second.items.map((item) => item.id), ['c1'])
  assert.equal(second.degraded.find((entry) => entry.accountId === gmail.id)?.reason, 'timeout')
  assert.equal(second.nextCursor, undefined)
  await assert.rejects(listUnifiedConnectedMailThreads(f.prisma, f.actor, { pageSize: 2, cursor: 'nonsense' }, mail),
    { code: 'STALE_CURSOR' })
})

/** The text and HTML parts of a base64url MIME message Nessie built. */
const mimePart = (raw: string, type: 'plain' | 'html'): string => {
  const source = Buffer.from(raw, 'base64url').toString('utf8')
  const match = new RegExp(`Content-Type: text/${type}[^\\r]*\\r\\nContent-Transfer-Encoding: base64\\r\\n\\r\\n`
    + '([A-Za-z0-9+/=\\r\\n]+?)(?:\\r\\n--|$)').exec(source)
  assert(match, `no ${type} part`)
  return Buffer.from(match[1]!.replace(/\s/g, ''), 'base64').toString('utf8')
}

dbTest('a rich Gmail draft is sanitized, verified bit for bit and sent as HTML', async (t) => {
  const f = await fixture(t)
  const account = await f.comms('google')
  let stored = ''
  let sent = ''
  const gmail = deps((url, method, body) => {
    if (url.endsWith('/messages/send')) {
      sent = (JSON.parse(body!) as { raw: string }).raw
      return respond({ id: 'sent-1' })
    }
    if (method === 'POST') {
      stored = (JSON.parse(body!) as { message: { raw: string } }).message.raw
      return respond({ id: 'draft-1', message: { id: 'msg-1' } })
    }
    const part = (type: 'plain' | 'html') => ({
      mimeType: `text/${type}`, body: { data: Buffer.from(mimePart(stored, type)).toString('base64url') },
    })
    return respond({ id: 'draft-1', message: { id: 'msg-1', payload: {
      mimeType: 'multipart/alternative',
      headers: [{ name: 'To', value: 'jana@example.test' }, { name: 'Subject', value: 'Rich' }],
      parts: [part('plain'), part('html')],
    } } })
  })
  const action = await composeDraftForUser(f.prisma, {
    ...f.actor, connectionId: account.id, idempotencyKey: randomUUID(),
    message: { to: ['jana@example.test'], subject: 'Rich', format: 'rich',
      body: '<p>Hello <strong>there</strong></p><script>alert(1)</script>' },
  }, gmail)
  const result = await sendDraftForUser(f.prisma, {
    ...f.actor, draftActionId: action.id, expectedFingerprint: action.contentFingerprint,
  }, gmail)
  assert.equal(result.status, 'sent')
  assert.match(mimePart(sent, 'html'), /<strong>there<\/strong>/)
  assert.doesNotMatch(mimePart(sent, 'html'), /script|alert/)
  assert.equal(mimePart(sent, 'plain').trim(), 'Hello there')
})

const smtp = () => {
  const sends: Array<{ subject: string; text: string; html?: string; attachments?: { content: Buffer }[] }> = []
  return { sends, sendMailbox: (async (_endpoints: unknown, mail: (typeof sends)[number]) => {
    sends.push(mail)
  }) as never }
}

const mail = (overrides: Record<string, unknown> = {}) => ({
  idempotencyKey: randomUUID(), to: ['to@example.test'], subject: 'Hello', body: 'Words', ...overrides,
})

dbTest('SMTP without a hold still sends before returning', async (t) => {
  const f = await fixture(t)
  const account = await f.mailbox()
  const transport = smtp()
  for (const holdMs of [undefined, 0]) {
    const result = await sendConnectedMailboxMail(f.prisma, f.actor, account.id, mail({ holdMs }),
      { encryptionSecret: KEY, sendMailbox: transport.sendMailbox })
    assert.equal(result.status, 'sent')
  }
  assert.equal(transport.sends.length, 2)
})

dbTest('SMTP Undo Send: held sealed, undone once, or swept and sent once', async (t) => {
  const f = await fixture(t)
  const account = await f.mailbox()
  const transport = smtp()
  const send = { encryptionSecret: KEY, sendMailbox: transport.sendMailbox }
  const request = mail({ holdMs: 100, format: 'rich', body: '<p>Secret <em>words</em></p>' })
  const files = [{ filename: 'a.txt', contentType: 'text/plain', content: Buffer.from('file bytes') }]
  const submit = (input: ReturnType<typeof mail>) =>
    sendConnectedMailboxMail(f.prisma, f.actor, account.id, input, send, undefined, files)

  const held = await submit(request)
  assert.equal(held.status, 'held')
  assert(held.sendAfter!.getTime() >= Date.now() + 3_000, 'a short hold is raised to five seconds')
  const row = await f.prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: held.actionId } })
  assert(row.heldCiphertext && !row.heldCiphertext.includes('Secret'))
  assert.equal((await submit(request)).status, 'held')
  assert.equal(await dispatchHeldMailboxSend(f.prisma, held.actionId, send), null, 'not due yet')

  const undo = { organizationId: f.actor.organizationId, userId: f.actor.userId,
    connectionId: account.id, actionId: held.actionId }
  await assert.rejects(undoHeldMailboxSend(f.prisma, { ...undo, userId: randomUUID() }), { code: 'NOT_FOUND' })
  assert.equal((await undoHeldMailboxSend(f.prisma, undo)).state, 'cancelled')
  assert.equal((await submit(request)).status, 'cancelled', 'a replay never revives an undone send')
  assert.equal(transport.sends.length, 0)
  assert.equal((await f.prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: held.actionId } }))
    .heldCiphertext, null)

  const second = await submit({ ...request, idempotencyKey: randomUUID() })
  await f.prisma.mailboxSendAction.update({ where: { id: second.actionId }, data: { sendAfter: LONG_AGO } })
  const later = { ...send, now: () => new Date(LONG_AGO.getTime() + 1_000) }
  const outcomes = await sweepDueMailboxSends(f.prisma, later)
  assert.deepEqual(outcomes.map((outcome) => [outcome.id, outcome.status]), [[second.actionId, 'sent']])
  assert.deepEqual(await sweepDueMailboxSends(f.prisma, later), [])
  assert.equal(transport.sends.length, 1)
  assert.match(transport.sends[0]!.html!, /<em>words<\/em>/)
  assert.equal(transport.sends[0]!.text, 'Secret words')
  assert.equal(transport.sends[0]!.attachments![0]!.content.toString(), 'file bytes')
  const done = await f.prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: second.actionId } })
  assert.deepEqual([done.state, done.heldCiphertext, done.sendAfter], ['sent', null, null])
  await assert.rejects(undoHeldMailboxSend(f.prisma, { ...undo, actionId: second.actionId }),
    { code: 'STALE_CURSOR' })
})

dbTest('a held SMTP send does not leave once its mailbox changed hands', async (t) => {
  const f = await fixture(t)
  const account = await f.mailbox()
  const transport = smtp()
  const send = { encryptionSecret: KEY, sendMailbox: transport.sendMailbox }
  const held = await sendConnectedMailboxMail(f.prisma, f.actor, account.id, mail({ holdMs: 15_000 }), send)
  await f.prisma.mailboxConnection.update({ where: { id: account.id }, data: { ownershipRevision: { increment: 1 } } })
  await f.prisma.mailboxSendAction.update({ where: { id: held.actionId }, data: { sendAfter: LONG_AGO } })
  const outcome = await dispatchHeldMailboxSend(f.prisma, held.actionId,
    { ...send, now: () => new Date(LONG_AGO.getTime() + 1_000) })
  assert.equal(outcome?.status, 'ready')
  assert.equal(transport.sends.length, 0)
})

dbTest('Microsoft drafts: create, hold, undo, hold again and send once', async (t) => {
  const f = await fixture(t)
  const account = await f.comms('microsoft')
  const calls: Call[] = []
  const server = graph(calls)
  const outlook = deps((url, method, body) => server.handle(url, method, body))
  const input = {
    ...f.actor, connectionId: account.id, idempotencyKey: randomUUID(),
    message: { to: ['to@example.test'], subject: 'Outlook', body: 'Words' },
  }
  const sends = () => calls.filter((call) => call.path.endsWith('/send')).length
  const action = await composeMicrosoftDraftForUser(f.prisma, input, outlook)
  assert.deepEqual([action.state, action.providerDraftId], ['draft', 'draft-1'])
  assert.equal((await composeMicrosoftDraftForUser(f.prisma, input, outlook)).id, action.id)
  await assert.rejects(composeMicrosoftDraftForUser(f.prisma,
    { ...input, message: { ...input.message, body: 'Other' } }, outlook), { code: 'DRAFT_CHANGED' })

  const hold = () => sendMicrosoftDraftForUser(
    f.prisma,
    { ...f.actor, draftActionId: action.id, holdMs: 15_000 },
    outlook,
  )
  assert.equal((await hold()).status, 'held')
  assert.equal((await undoHeldMicrosoftSend(f.prisma, { ...f.actor, draftActionId: action.id })).state, 'draft')

  // Edited in Outlook after Nessie wrote it: refused, and left as a draft.
  server.draft.subject = 'Changed in Outlook'
  await assert.rejects(hold(), { code: 'DRAFT_CHANGED' })
  server.draft.subject = 'Outlook'
  const held = await hold()
  assert.equal(held.status, 'held')
  await assert.rejects(dispatchClaimedMicrosoftDraft(f.prisma, action.id, outlook), { code: 'DRAFT_NOT_SENDABLE' })
  assert.equal(sends(), 0)

  const due = { ...outlook, now: () => new Date(Date.now() + 16_000) }
  assert.equal((await dispatchClaimedMicrosoftDraft(f.prisma, action.id, due)).status, 'sent')
  await assert.rejects(dispatchClaimedMicrosoftDraft(f.prisma, action.id, due), { code: 'DRAFT_NOT_SENDABLE' })
  assert.equal(sends(), 1)
})
