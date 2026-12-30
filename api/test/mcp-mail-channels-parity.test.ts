import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { AgentAccessScope } from '@prisma/client'

import type { GrantedMailbox, McpMailRuntime } from '../src/mcp/mail-runtime.js'
import { beginMailUpload, binaryFields, fileDetails, openMailUpload } from '../src/mcp/mail-upload.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { channelsInboxTools } from '../src/mcp/tools/channels-inbox.js'
import { mailTools } from '../src/mcp/tools/mail.js'
import { hasAnyMailAccessScope } from '../src/mcp/scopes.js'

const ORG_ID = '11111111-1111-4111-8111-111111111111'
const TEAM_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '33333333-3333-4333-8333-333333333333'
const PROJECT_ID = '44444444-4444-4444-8444-444444444444'
const SPACE_ID = '55555555-5555-4555-8555-555555555555'
const CHANNEL_ID = '66666666-6666-4666-8666-666666666666'
const THREAD_ID = '77777777-7777-4777-8777-777777777777'
const DRAFT_ID = '88888888-8888-4888-8888-888888888888'
const ACTION_ID = '99999999-9999-4999-8999-999999999999'

const mailboxes: GrantedMailbox[] = [
  {
    accountId: 'gm-1',
    address: 'alex@gmail.example',
    grantId: 'grant-gm',
    label: 'Gmail Work',
    scope: 'personal',
    source: 'gmail',
    canCompose: true,
    canSend: true,
    status: 'active',
  },
  {
    accountId: 'ms-1',
    address: 'alex@contoso.example',
    grantId: 'grant-ms',
    label: 'Microsoft 365',
    scope: 'personal',
    source: 'microsoft',
    canCompose: true,
    canSend: true,
    status: 'active',
  },
  {
    accountId: 'imap-1',
    address: 'ops@example.test',
    grantId: 'grant-imap',
    label: 'Ops IMAP',
    scope: 'shared',
    source: 'mailbox',
    canCompose: true,
    canSend: true,
    status: 'active',
  },
]

const buildMailRuntime = (
  calls: { organised?: unknown; draftCreated?: unknown; sent?: unknown; undone?: unknown; rsvp?: unknown },
): McpMailRuntime => ({
  credentialId: 'cred-1',
  userId: USER_ID,
  teamId: TEAM_ID,
  secret: 'test-secret-key',
  signal: new AbortController().signal,
  allowed: async () => true,
  writeAllowed: async () => true,
  sendAllowed: async () => true,
  observe: () => {},
  grants: async () => mailboxes,
  releaseGrants: async () => mailboxes,
  run: async (_account, work) => work(new AbortController().signal),
  threadUrl: async path => `https://nessie.example${path}`,
  page: async (account) => ({
    items: [{
      id: `${account.source}-thread-1`,
      from: 'sender@example.test',
      subject: 'Invoice & Sync',
      snippet: 'Please review the attached receipt.',
      receivedAt: '2026-12-07T10:00:00.000Z',
      unread: true,
      flagged: true,
      hasAttachments: true,
      messageCount: 1,
    }],
  }),
  thread: async (account, input) => ({
    id: input.threadId,
    earlierMessagesMayExist: false,
    messages: [{
      id: 'msg-1',
      threadId: input.threadId,
      messageId: '<msg-1@example.test>',
      inReplyTo: null,
      from: 'sender@example.test',
      to: [account.address],
      cc: [],
      receivedAt: '2026-12-07T10:00:00.000Z',
      subject: 'Invoice & Sync',
      blockedRemoteContent: false,
      bodyFormat: 'text',
      body: 'Agenda attached.',
      attachments: [{
        filename: 'agenda.txt',
        contentType: 'text/plain',
        sizeBytes: 18,
        downloadPath: '/api/v1/comms/mail/accounts/private/secret',
      }],
      calendarInvite: {
        uid: 'cal-uid-1',
        summary: 'Design review',
        startsAt: '2026-12-08T14:00:00.000Z',
        endsAt: '2026-12-08T14:30:00.000Z',
        organizer: 'sender@example.test',
      },
      deliveryReport: {
        action: 'failed',
        diagnostic: '550 user unknown',
        finalRecipient: 'missing@example.test',
        originalMessageId: '<orig@example.test>',
        status: '5.1.1',
      },
    }],
  }),
  folders: async () => [
    { id: 'INBOX', name: 'Inbox', role: 'inbox', unreadCount: 3, selectable: true },
    { id: 'drafts', name: 'Drafts', role: 'drafts', unreadCount: 1, selectable: true },
    { id: 'trash', name: 'Trash', role: 'trash', unreadCount: 0, selectable: true },
    { id: 'Projects', name: 'Projects', role: 'custom', unreadCount: 2, selectable: true },
  ],
  attachment: async () => ({
    filename: 'agenda.txt',
    contentType: 'text/plain',
    content: Buffer.from('Meeting agenda line 1', 'utf8'),
  }),
  actions: {
    uploadFile: async (input) => ({
      attachmentId: ACTION_ID,
      filename: input.filename ?? 'upload.txt',
      contentType: input.contentType ?? 'text/plain',
      sizeBytes: 12,
    }),
    organise: async (account, input) => {
      calls.organised = { source: account.source, input }
      return { updatedCount: input.threadIds.length, threadIds: input.threadIds }
    },
    createDraft: async (account, input) => {
      calls.draftCreated = { source: account.source, input }
      return {
        draftId: DRAFT_ID,
        revision: 1,
        contentFingerprint: 'fp-1',
        reviewUrl: `https://nessie.example/channels/inbox/mail/${account.source}`
          + `/${account.accountId}/compose?draftId=${DRAFT_ID}`,
      }
    },
    updateDraft: async () => ({
      draftId: DRAFT_ID,
      revision: 2,
      contentFingerprint: 'fp-2',
      reviewUrl: `https://nessie.example/channels/inbox/mail/microsoft/ms-1/compose?draftId=${DRAFT_ID}`,
    }),
    listDrafts: async () => [{
      draftId: DRAFT_ID,
      mailboxId: 'grant-ms',
      provider: 'microsoft',
      state: 'draft',
      revision: 1,
      contentFingerprint: 'fp-1',
      sendAfter: null,
      updatedAt: '2026-12-07T10:05:00.000Z',
      reviewUrl: `https://nessie.example/channels/inbox/mail/microsoft/ms-1/compose?draftId=${DRAFT_ID}`,
    }],
    getDraft: async () => ({
      draft: { subject: 'Hello', body: 'World' },
      reviewUrl: `https://nessie.example/channels/inbox/mail/microsoft/ms-1/compose?draftId=${DRAFT_ID}`,
    }),
    discardDraft: async (_account, draftId) => ({ draftId, state: 'discarded' }),
    send: async (account, input) => {
      calls.sent = { source: account.source, input }
      return {
        status: 'held',
        actionId: ACTION_ID,
        sendAfter: '2026-12-07T10:00:15.000Z',
        undoUrl: `https://nessie.example/api/v1/comms/mail/accounts/${account.source}`
          + `/${account.accountId}/send-actions/${ACTION_ID}/undo`,
        reviewUrl: `https://nessie.example/channels/inbox/mail/${account.source}`
          + `/${account.accountId}/compose?draftId=${ACTION_ID}`,
      }
    },
    undoSend: async (account, actionId) => {
      calls.undone = { source: account.source, actionId }
      return { status: 'cancelled', state: 'cancelled', actionId }
    },
    calendarRsvp: async (account, input) => {
      calls.rsvp = { source: account.source, input }
      return { status: 'accepted', dispatchedVia: 'microsoft', conflicts: [] }
    },
  } as unknown as NonNullable<McpMailRuntime['actions']>,
})

const buildContext = (scopes: AgentAccessScope[], calls: Record<string, unknown> = {}): McpToolContext => ({
  scopes,
  adminOrigin: 'https://nessie.example',
  actorContext: {
    actor: { actorType: 'user', actorId: USER_ID },
    tenant: { organizationId: ORG_ID, teamId: TEAM_ID },
    actionContext: { agentCredentialId: 'cred-1', uoaTeamRoles: {} },
  },
  checkPolicy: async () => ({ allowed: true, policySource: 'default', reasonCode: 'ALLOWED' }),
  isProjectAccessibleToActor: async () => true,
  knowledge: {
    buildViewer: async () => ({ userId: USER_ID, team: { teamId: TEAM_ID, projectIds: new Set([PROJECT_ID]),
      agentIds: new Set(), archivedProjectIds: new Set() }, projectIds: new Set([PROJECT_ID]), bypass: false }),
    provider: {
      getSpace: async () => ({
        id: SPACE_ID,
        organizationId: ORG_ID,
        projectId: PROJECT_ID,
        ownerAgentId: null,
        visibility: 'project',
        userId: '99999999-0000-4000-8000-000000000000',
        memberUserIds: ['99999999-0000-4000-8000-000000000000'],
        memberAgentIds: [],
      }),
    },
  },
  fileService: { store: async () => ({ attachment: { id: ACTION_ID } }) },
  prisma: {
    project: { findFirst: async () => ({ id: PROJECT_ID, organizationId: ORG_ID }) },
    thread: {
      findFirst: async () => ({
        id: THREAD_ID,
        channel: {
          id: CHANNEL_ID,
          organizationId: ORG_ID,
          projectId: null,
          type: 'standard',
          visibility: 'public',
          systemChannelType: null,
        },
      }),
    },
    agentTicketWork: { findFirst: async () => null },
    channelMember: { findMany: async () => [{ userId: USER_ID }, { userId: '44444444-0000-4000-8000-000000000000' }] },
  },
  mail: buildMailRuntime(calls),
} as unknown as McpToolContext)

const findMailTool = (name: string) => mailTools().find(tool => tool.name === name)!
const findChannelTool = (name: string) => channelsInboxTools().find(tool => tool.name === name)!

test('tools/list keeps the team and tool dispatch envelope while Mail and Channels · Inbox are discoverable', async () => {
  const context = buildContext(['mail_read', 'channels_read'])
  const server = buildNessieMcpServer({ teams: [], scopes: context.scopes, contextIn: async () => ({ context }) })
  const client = new Client({ name: 'parity-test', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  try {
    await server.connect(service)
    await client.connect(caller)
    const listed = await client.listTools()
    assert.deepEqual(
      listed.tools.map(t => t.name).sort(),
      [
        'nessie_skill_get',
        'nessie_team_list',
        'nessie_team_target',
        'nessie_tool_run_delete',
        'nessie_tool_run_read',
        'nessie_tool_run_write',
        'nessie_tool_section_get',
        'nessie_tool_section_list',
      ],
    )
    const mailSection = await client.callTool({ name: 'nessie_tool_section_get', arguments: { section: 'mail' } })
    const mailJson = JSON.stringify(mailSection.content)
    for (const expected of [
      'nessie_mail_accounts_list', 'nessie_mail_folders_list', 'nessie_mail_search',
      'nessie_mail_thread_get', 'nessie_mail_organise', 'nessie_mail_attachment_read',
      'nessie_mail_attachment_save_to_docs', 'nessie_mail_file_upload', 'nessie_mail_draft_get',
      'nessie_mail_draft_write', 'nessie_mail_send', 'nessie_mail_send_undo',
      'nessie_mail_send_status',
      'nessie_mail_create_ticket', 'nessie_mail_send_to_finance', 'nessie_mail_calendar_rsvp',
    ]) {
      assert.match(mailJson, new RegExp(expected))
    }
    const inboxSection = await client.callTool({
      name: 'nessie_tool_section_get',
      arguments: { section: 'channels-inbox' },
    })
    const inboxJson = JSON.stringify(inboxSection.content)
    for (const expected of [
      'nessie_channels_inbox_unread', 'nessie_channels_threads_list', 'nessie_channels_list',
      'nessie_channels_messages_read', 'nessie_channels_mark_read', 'nessie_channels_message_send',
    ]) {
      assert.match(inboxJson, new RegExp(expected))
    }
  } finally {
    await client.close()
    await server.close()
  }
})

test('Microsoft 365, Gmail & IMAP accounts, folders, All Inboxes search & attachment reads work', async () => {
  const context = buildContext(['mail_read'])
  const accounts = await findMailTool('nessie_mail_accounts_list').run(context, {}) as {
    mailboxes: Array<{ provider: string; mailboxId: string; canCompose: boolean; canSend: boolean; status: string }>
  }
  assert.deepEqual(accounts.mailboxes.map(m => m.provider).sort(), ['gmail', 'imap', 'microsoft'])
  assert.equal(accounts.mailboxes[0]!.canSend, true)

  const folders = await findMailTool('nessie_mail_folders_list').run(context, { mailboxId: 'grant-ms' }) as {
    folders: Array<{ folderId: string; role: string }>
  }
  assert.deepEqual(folders.folders.map(f => f.role), ['inbox', 'custom'])

  const disallowed = await findMailTool('nessie_mail_search').run(context, {
    mailboxes: [{ mailboxId: 'grant-ms', folder: 'Drafts' }],
  })
  assert.match(JSON.stringify(disallowed), /unsupported_folder/)

  const allInboxes = await findMailTool('nessie_mail_search').run(context, {
    allInboxes: true,
    flaggedOnly: true,
    query: 'Invoice',
  }) as { mailboxes: Array<{ mailboxId: string; coverage: string; matches: Array<{ threadId: string }> }> }
  assert.equal(allInboxes.mailboxes.length, 3)
  assert.equal(allInboxes.mailboxes[1]!.coverage, 'microsoft_graph')

  const threadRef = allInboxes.mailboxes[1]!.matches[0]!.threadId
  const thread = await findMailTool('nessie_mail_thread_get').run(context, {
    mailboxId: 'grant-ms',
    threadId: threadRef,
  }) as {
    reviewUrl: string
    messages: Array<{
      calendarInvite: { uid: string }
      deliveryReport: { status: string }
      attachments: Array<{ attachmentRef: string; downloadPath?: string }>
    }>
  }
  assert.equal(
    thread.reviewUrl,
    'https://nessie.example/channels/inbox/mail/microsoft/ms-1/threads/microsoft-thread-1',
  )
  assert.equal(thread.messages[0]!.calendarInvite.uid, 'cal-uid-1')
  assert.equal(thread.messages[0]!.deliveryReport.status, '5.1.1')
  assert.equal(thread.messages[0]!.attachments[0]!.downloadPath, undefined)

  const extracted = await findMailTool('nessie_mail_attachment_read').run(context, {
    mailboxId: 'grant-ms',
    attachmentRef: thread.messages[0]!.attachments[0]!.attachmentRef,
  }) as { content: string; kind: string }
  assert.equal(extracted.kind, 'text')
  assert.match(extracted.content, /Meeting agenda/)
})

test('write, send, undo send, bridges & Channels · Inbox respect scopes and confirmations', async () => {
  const calls: Record<string, unknown> = {}
  assert.equal(hasAnyMailAccessScope(['mail_write']), true)
  assert.equal(hasAnyMailAccessScope(['mail_send']), true)
  assert.equal(hasAnyMailAccessScope(['channels_read']), false)

  await assert.rejects(() => findMailTool('nessie_mail_send').run(buildContext(['mail_read']), {}), McpScopeError)
  await assert.rejects(() => findMailTool('nessie_mail_organise').run(buildContext(['mail_read']), {}), McpScopeError)
  await assert.rejects(() => findMailTool('nessie_mail_calendar_rsvp').run(buildContext(['mail_read']), {}), McpScopeError)
  await assert.rejects(
    () => findMailTool('nessie_mail_file_upload').run(buildContext(['mail_write']), { documentId: PROJECT_ID }),
    McpScopeError,
  )
  await assert.rejects(
    () => findMailTool('nessie_mail_send').run(buildContext(['mail_send']), { documentIds: [PROJECT_ID] }),
    McpScopeError,
  )
  await assert.rejects(
    () => findChannelTool('nessie_channels_inbox_unread').run(buildContext(['mail_read']), {}),
    McpScopeError,
  )

  const readCtx = buildContext([
    'mail_read', 'mail_write', 'mail_send', 'calendar_read', 'calendar_write',
    'documents_read', 'documents_write',
    'boards_write', 'finance_write', 'channels_read', 'channels_write',
  ], calls)
  const search = await findMailTool('nessie_mail_search').run(readCtx, { mailboxes: [{ mailboxId: 'grant-ms' }] }) as {
    mailboxes: Array<{ matches: Array<{ threadId: string }> }>
  }
  const msThreadRef = search.mailboxes[0]!.matches[0]!.threadId

  const docsBlocked = await findMailTool('nessie_mail_attachment_save_to_docs').run(readCtx, {
    mailboxId: 'grant-ms',
    threadId: msThreadRef,
    messageId: 'msg-1',
    attachmentIndex: 0,
    spaceId: SPACE_ID,
  })
  assert.match(JSON.stringify(docsBlocked), /CONFIRM_SHARED_SPACE_REQUIRED/)

  const ticketBlocked = await findMailTool('nessie_mail_create_ticket').run(readCtx, {
    mailboxId: 'grant-ms',
    threadId: msThreadRef,
    projectId: PROJECT_ID,
  })
  assert.match(JSON.stringify(ticketBlocked), /CONFIRM_SHARED_PROJECT_REQUIRED/)

  const financeBlocked = await findMailTool('nessie_mail_send_to_finance').run(readCtx, {
    mailboxId: 'grant-ms',
    threadId: msThreadRef,
    messageId: 'msg-1',
    attachmentIndex: 0,
  })
  assert.match(JSON.stringify(financeBlocked), /CONFIRM_SHARED_FINANCE_REQUIRED/)

  const organised = await findMailTool('nessie_mail_organise').run(readCtx, {
    mailboxId: 'grant-ms',
    threadIds: [msThreadRef],
    action: 'archive',
  })
  assert.match(JSON.stringify(organised), /"updatedCount":1/)

  const held = await findMailTool('nessie_mail_send').run(readCtx, {
    mailboxId: 'grant-ms',
    to: ['bob@example.test'],
    subject: 'Follow-up',
    body: '**Hello** team',
  })
  assert.match(JSON.stringify(held), /"status":"held"/)
  const undone = await findMailTool('nessie_mail_send_undo').run(readCtx, {
    mailboxId: 'grant-ms',
    actionId: ACTION_ID,
  })
  assert.match(JSON.stringify(undone), /"status":"cancelled"/)

  const rsvp = await findMailTool('nessie_mail_calendar_rsvp').run(readCtx, {
    mailboxId: 'grant-ms',
    threadId: msThreadRef,
    messageId: 'msg-1',
    response: 'accept',
  })
  assert.match(JSON.stringify(rsvp), /"dispatchedVia":"microsoft"/)

  const secretRefused = await findChannelTool('nessie_channels_message_send').run(readCtx, {
    threadId: THREAD_ID,
    content: 'Token: ghp_1234567890abcdefghijklmnopqrstuvwxyzABCD',
  })
  assert.match(JSON.stringify(secretRefused), /SECRET_INTERCEPTED/)

  const channelBlocked = await findChannelTool('nessie_channels_message_send').run(readCtx, {
    threadId: THREAD_ID,
    content: 'Sharing thread',
    mailShare: { mailboxId: 'grant-ms', threadId: msThreadRef, includeExcerpt: true },
  })
  assert.match(JSON.stringify(channelBlocked), /CONFIRM_SHARED_CHANNEL_REQUIRED/)
})

test('mail upload issues a scoped binary PUT and IMAP explains direct compose before drafting', async () => {
  const ctx = buildContext(['mail_write', 'mail_send'])
  const actorContext = { ...ctx.actorContext,
    actionContext: { ...ctx.actorContext.actionContext, agentCredentialId: PROJECT_ID } }
  const context: McpToolContext = { ...ctx, actorContext,
    beginUpload: (details, target) => beginMailUpload(ctx.mail!.secret, 'https://api.example.test', actorContext, details, target) }
  const upload = findMailTool('nessie_mail_file_upload')
  const details = { filename: 'report.pdf', contentType: 'application/pdf', sizeBytes: 2_300_000 }
  const result = await upload.run(context, details) as { uploadUrl: string; headers: { Authorization: string } }
  assert.equal(result.uploadUrl, 'https://api.example.test/mcp/mail/uploads')
  const token = result.headers.Authorization.slice(7)
  const ticket = openMailUpload(context.mail!.secret, token)
  assert.ok(ticket)
  assert.equal(ticket.teamId, TEAM_ID)
  assert.equal(ticket.organizationId, ORG_ID)
  assert.equal(ticket.userId, USER_ID)
  assert.equal(ticket.sizeBytes, details.sizeBytes)
  assert.equal(openMailUpload(context.mail!.secret, token, ticket.issued + 300_000), null)
  assert.equal(openMailUpload('another-key', token), null)
  for (const sizeBytes of [0, 25 * 1024 * 1024 + 1]) {
    assert.equal(fileDetails.safeParse({ ...details, sizeBytes }).success, false)
  }
  assert.ok(binaryFields.sizeBytes.safeParse(10 * 1024 * 1024).success)
  assert.ok(!binaryFields.sizeBytes.safeParse(10 * 1024 * 1024 + 1).success)
  assert.match(result.headers.Authorization, /^Bearer mu1\./)
  assert.match(JSON.stringify(await upload.run(context, { ...details, text: 'x' })), /VALIDATION_ERROR/)
  const imap = { mailboxId: 'grant-imap', action: 'create' }
  assert.match(JSON.stringify(await findMailTool('nessie_mail_draft_write').run(context, imap)), /nessie_mail_send/)
  assert.match(JSON.stringify(await findMailTool('nessie_mail_send').run(context, {
    mailboxId: 'grant-gm', draftId: DRAFT_ID, attachmentIds: [ACTION_ID],
  })), /VALIDATION_ERROR/)
})
