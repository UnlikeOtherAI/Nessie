import assert from 'node:assert/strict'
import test from 'node:test'

import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import type { FetchLike } from '@nessie/comms-microsoft'
import type { KnowledgeProvider, KnowledgeSpaceRecord } from '@nessie/knowledge'
import { hashJsonValue, type FileService } from '@nessie/runtime'
import { parseOrganizationId } from '@nessie/schemas'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import {
  freezeM365SendApproval, hasConsumedM365SendApproval, M365ApprovalResumeError, resolveFrozenM365SendApproval,
} from '../execute/m365-send-approval.js'
import { runContext } from '../execute/tool-run-context.fixture.js'
import { prepareLocalFixtureActor } from '../local-human-authority.fixture.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { CONFIRM_SHARED_SPACE_ERROR } from './mail-attachment-save.js'
import {
  runM365AccountsListTool,
  runM365AttachmentSaveTool,
  runM365FoldersListTool,
  runM365OrganiseTool,
  runM365SearchTool,
  runM365SendTool,
  runM365ThreadReadTool,
} from './m365-mail-tools.js'

const ORGANIZATION = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const AGENT = '33333333-3333-4333-8333-333333333333'
const CHANNEL = '44444444-4444-4444-8444-444444444444'
const CONNECTION = '77777777-7777-4777-8777-777777777777'
const TEAM = '99999999-9999-4999-8999-999999999999'
const SPACE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OWNER_SCOPE = { scopeId: USER, scopeType: 'user' }

const withAuthSecret = async (work: () => Promise<void>) => {
  const original = process.env.NESSIE_AUTH_SECRET
  process.env.NESSIE_AUTH_SECRET = 'm365-mail-tools-test-secret'
  try {
    await work()
  } finally {
    if (original === undefined) delete process.env.NESSIE_AUTH_SECRET
    else process.env.NESSIE_AUTH_SECRET = original
  }
}

const PROJECT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const makeContext = async (options: {
  agentGranted?: boolean
  scopes?: string[]
  approval?: { approvalId: string; approvalProof: string }
  approvedArgs?: Record<string, unknown>
  consumed?: boolean
} = {}) => {
  const sink = createConsumedSourceSink()
  const scopes = options.scopes ?? ['Mail.Read', 'Mail.ReadWrite', 'Mail.Send']
  const row = {
    id: CONNECTION,
    status: 'active',
    label: 'Alex M365',
    provider: 'microsoft',
    externalTenantId: 'tenant',
    externalUserId: 'alex@contoso.example',
    organizationId: ORGANIZATION,
    ownerUserId: USER,
    teamId: TEAM,
    disabledCapabilities: [],
    grantedScopes: scopes,
  }
  const agentGranted = options.agentGranted ?? true
  const prisma = {
    $queryRaw: async () => [],
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findFirst: async () => ({ id: USER, role: 'member' }),
      findUnique: async () => ({ role: 'member', deactivatedAt: null }),
    },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findMany: async () => [{ id: TEAM, externalTeamId: null }],
      findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    channelMember: { findMany: async () => [{ channelId: CHANNEL }] },
    project: { findMany: async () => [{ id: PROJECT, archivedAt: null }] },
    projectMember: { findMany: async () => [{ projectId: PROJECT }] },
    knowledgeSpace: { findMany: async () => [] },
    agent: { findMany: async () => [], findUnique: async () => ({ visibility: 'team' }) },
    guestSetup: { count: async () => 0 },
    teamMember: { findMany: async () => [{ teamId: TEAM }],
      findFirst: async () => ({ id: TEAM, role: 'member' }), findUnique: async () => ({ id: TEAM, role: 'member' }) },
    approvalRequest: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        if (!options.approval || !options.approvedArgs) return null
        const argsHash = hashJsonValue(options.approvedArgs)
        if (where.argsHash !== undefined && where.argsHash !== argsHash) return null
        if (where.id !== options.approval.approvalId || where.continuationToken !== options.approval.approvalProof
          || where.toolName !== 'm365_send' || (where.proofConsumedAt !== null) !== Boolean(options.consumed)) return null
        return { id: where.id, argsHash, runId: 'original', resumeState: { args: options.approvedArgs } }
      },
    },
    run: { findUnique: async () => ({ continuationOfRunId: 'original' }) },
    commsConnection: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        if ('mailboxAgentAccess' in where) {
          return agentGranted ? row : null
        }
        return row
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        if (where.provider && where.provider !== 'microsoft') return []
        if ('mailboxAgentAccess' in where && !agentGranted) return []
        return [row]
      },
      findUnique: async ({ where }: { where: { id: string } }) => {
        if (where.id !== CONNECTION) return null
        return {
          ...row,
          credential: {
            accessTokenCiphertext: sealSecret(
              resolveWorkerAtRestKeyRing(),
              'graph-mail-token',
              AT_REST_SECRET_PURPOSE.commsCredential,
            ),
            refreshTokenCiphertext: null,
            expiresAt: new Date(Date.now() + 3_600_000),
            updatedAt: new Date(),
          },
        }
      },
      updateMany: async () => ({ count: 1 }),
    },
    mailboxConnection: {
      findMany: async () => [],
    },
  }
  const context = {
    agentId: AGENT,
    agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: USER, actorType: 'user', roles: [] },
      ...(options.approval ? { approval: options.approval } : {}),
      actionContext: { effectiveUserId: USER, purpose: 'chat', requestId: 'test' },
      tenant: { organizationId: parseOrganizationId(ORGANIZATION), teamId: TEAM },
    },
    channel: { id: CHANNEL, organizationId: parseOrganizationId(ORGANIZATION), owningTeamId: TEAM },
    consumedSources: sink,
    prisma,
    run: { id: 'run-1', messageId: 'message-1', principalUserId: null, threadId: 'thread-1' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  const actorContext = await prepareLocalFixtureActor(context.prisma, context.actorContext)
  return { consumed: () => sink.list(), context: { ...context, actorContext } }
}

const graphStub = (
  handler: (url: string, init?: { method?: string; body?: string | ArrayBuffer }) => {
    status?: number
    body?: unknown
    bytes?: Uint8Array
  },
) => {
  const calls: Array<{ method: string; url: string }> = []
  const fetch: FetchLike = async (url, init) => {
    const method = init?.method ?? 'GET'
    calls.push({ method, url })
    const { status = 200, body = {}, bytes } = handler(url, init)
    return {
      ok: status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
      ...(bytes ? { bytes: async (_maxBytes: number) => bytes } : {}),
    }
  }
  return { calls, fetch }
}

const makeSpace = (overrides: Partial<KnowledgeSpaceRecord> = {}): KnowledgeSpaceRecord => ({
  channelId: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  createdBy: USER,
  deletedAt: null,
  description: null,
  id: SPACE,
  memberAgentIds: [],
  memberUserIds: [],
  metadata: null,
  name: 'Team Docs',
  organizationId: ORGANIZATION,
  ownerAgentId: null,
  privateToAgentId: null,
  projectId: PROJECT,
  sensitivityTier: 'normal',
  teamId: TEAM,
  threadId: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
  userId: null,
  visibility: 'team',
  writeRestricted: false,
  ...overrides,
})

test('two-key grant refuses M365 search when MailboxAgentAccess is missing before any Graph call', () =>
  withAuthSecret(async () => {
    const { consumed, context } = await makeContext({ agentGranted: false })
    const stub = graphStub(() => ({ body: { value: [] } }))
    await assert.rejects(
      runM365SearchTool(context, { query: 'invoice' }, { fetch: stub.fetch }),
      /not granted access to that Microsoft 365 mailbox/i,
    )
    assert.deepEqual(stub.calls, [])
    assert.deepEqual(consumed(), [OWNER_SCOPE])
  }))

test('authorized M365 mail tools list accounts/folders, search, read threads, and organise with user scope stamp', () =>
  withAuthSecret(async () => {
    const { consumed, context } = await makeContext({ agentGranted: true })
    const sampleMessage = {
      id: 'msg-1',
      conversationId: 'conv-1',
      subject: 'Q4 Budget',
      bodyPreview: 'See attached budget',
      receivedDateTime: '2026-12-07T10:00:00Z',
      isRead: false,
      hasAttachments: true,
      flag: { flagStatus: 'notFlagged' },
      from: { emailAddress: { name: 'Sam', address: 'sam@contoso.example' } },
      toRecipients: [{ emailAddress: { address: 'alex@contoso.example' } }],
      ccRecipients: [],
      body: { contentType: 'text', content: 'Please review Q4 budget.' },
      attachments: [{
        id: 'att-1',
        name: 'budget.txt',
        contentType: 'text/plain',
        size: 14,
        isInline: false,
        '@odata.type': '#microsoft.graph.fileAttachment',
      }],
    }
    const stub = graphStub((url, init) => {
      if (url.includes('/mailFolders')) {
        return {
          body: {
            value: [{
              id: 'inbox',
              displayName: 'Inbox',
              wellKnownName: 'inbox',
              unreadItemCount: 1,
              totalItemCount: 5,
            }],
          },
        }
      }
      if (url.includes('/messages/msg-1') && init?.method === 'PATCH') {
        return { status: 200, body: {} }
      }
      if (url.includes('/messages')) {
        return { body: { value: [sampleMessage] } }
      }
      return { body: {} }
    })

    const accountsRes = await runM365AccountsListTool(context)
    assert.equal(accountsRes.toolName, 'm365_accounts_list')
    assert.match(accountsRes.outputPreview, /alex@contoso\.example/)

    const foldersRes = await runM365FoldersListTool(context, {}, { fetch: stub.fetch })
    assert.equal(foldersRes.toolName, 'm365_folders_list')
    assert.match(foldersRes.outputPreview, /Inbox/)

    const searchRes = await runM365SearchTool(context, { query: 'Budget' }, { fetch: stub.fetch })
    assert.equal(searchRes.toolName, 'm365_search')
    assert.match(searchRes.outputPreview, /Q4 Budget/)

    const readRes = await runM365ThreadReadTool(context, { threadId: 'conv-1' }, { fetch: stub.fetch })
    assert.equal(readRes.toolName, 'm365_thread_read')
    assert.match(readRes.outputPreview, /Please review Q4 budget/)

    const orgRes = await runM365OrganiseTool(
      context,
      { threadIds: ['conv-1'], markRead: true, flagged: true },
      { fetch: stub.fetch },
    )
    assert.equal(orgRes.toolName, 'm365_organise')
    assert.ok(stub.calls.some((call) => call.method === 'PATCH'))
    assert.deepEqual(consumed(), [OWNER_SCOPE])
  }))

test('m365_attachment_save blocks Only you personal mail copy into shared Docs without confirmSharedSpace', () =>
  withAuthSecret(async () => {
    const { context } = await makeContext({ agentGranted: true })
    const pdfBytes = Buffer.from('%PDF-1.4 sample')
    const stub = graphStub((url) => {
      if (url.includes('/attachments/att-1/$value')) {
        return { bytes: pdfBytes }
      }
      if (url.includes('/attachments')) {
        return {
          body: {
            value: [{
              id: 'att-1',
              name: 'invoice.pdf',
              contentType: 'application/pdf',
              size: pdfBytes.byteLength,
              isInline: false,
              '@odata.type': '#microsoft.graph.fileAttachment',
            }],
          },
        }
      }
      if (url.includes('/messages/msg-1')) {
        return { body: { id: 'msg-1', conversationId: 'conv-1', isDraft: false } }
      }
      return { body: {} }
    })

    let storedCount = 0
    const createdPages: unknown[] = []
    const files = {
      store: async () => {
        storedCount += 1
        return {
          attachment: {
            id: 'att-stored-1',
            filename: 'invoice.pdf',
            mime: 'application/pdf',
            sizeBytes: BigInt(pdfBytes.byteLength),
          },
          bytesWritten: pdfBytes.byteLength,
        }
      },
    } as unknown as FileService
    const provider = {
      getSpace: async () => makeSpace(),
      createPage: async (input: unknown) => {
        createdPages.push(input)
        return { id: 'page-1', title: 'invoice.pdf', spaceId: SPACE }
      },
      publishPage: async () => ({ id: 'page-1' }),
    } as unknown as KnowledgeProvider

    await assert.rejects(
      runM365AttachmentSaveTool(
        context,
        {
          threadId: 'conv-1',
          messageId: 'msg-1',
          attachmentIndex: 0,
          saveToDocs: { spaceId: SPACE },
        },
        { fetch: stub.fetch, saveDeps: { files, provider } },
      ),
      new RegExp(CONFIRM_SHARED_SPACE_ERROR),
    )
    assert.equal(storedCount, 0)
    assert.equal(createdPages.length, 0)

    const allowed = await runM365AttachmentSaveTool(
      context,
      {
        threadId: 'conv-1',
        messageId: 'msg-1',
        attachmentIndex: 0,
        saveToDocs: { spaceId: SPACE, confirmSharedSpace: true },
      },
      { fetch: stub.fetch, saveDeps: { files, provider } },
    )
    assert.equal(allowed.toolName, 'm365_attachment_save')
    assert.equal(storedCount, 1)
    assert.equal(createdPages.length, 1)
  }))

test('m365_send refuses execution without a consumed approval proof', () =>
  withAuthSecret(async () => {
    const { context } = await makeContext({
      agentGranted: true,
      approval: { approvalId: 'approval-1', approvalProof: 'forged-token' },
    })
    await assert.rejects(
      runM365SendTool(context, {
        accountId: CONNECTION,
        to: ['recipient@example.com'],
        subject: 'Status',
        body: 'Update body',
      }),
      /Explicit human approval is required/i,
    )
  }))

test('a direct Microsoft approval pins the selected mailbox and every send field at resume and execution', async () => {
  const approval = { approvalId: 'approval-1', approvalProof: 'fixture' }
  const forwarded = {
    source: 'microsoft' as const, accountId: CONNECTION, threadId: 'thread', messageId: 'message', attachmentIndex: 0,
  }
  const message = {
    to: ['one@example.test'], cc: ['two@example.test'], bcc: ['three@example.test'],
    subject: 'Status', body: 'Reviewed body', format: 'plain' as const,
    attachmentIds: [SPACE], documentIds: [PROJECT], forwardedAttachments: [forwarded],
    inReplyTo: 'original', replyToThreadId: 'thread',
  }
  const args = { accountId: CONNECTION, ...message }
  const run = runContext()
  run.agent.id = AGENT
  run.channel.organizationId = ORGANIZATION
  run.channel.owningTeamId = TEAM
  const { context: initial } = await makeContext()
  const frozen = await freezeM365SendApproval(initial.prisma, run, initial.actorContext, message)
  assert.deepEqual(frozen.args, { mode: 'direct', ...args })

  const { context } = await makeContext({ approval, approvedArgs: frozen.args })
  const { context: consumed } = await makeContext({ approval, approvedArgs: frozen.args, consumed: true })
  const resume = (input: Record<string, unknown>) =>
    resolveFrozenM365SendApproval(context.prisma, run, context.actorContext, input)
  assert.deepEqual((await resume(message))?.executionArgs, args)
  assert.deepEqual((await resume(args))?.authorizationArgs, frozen.args)
  assert.ok(await hasConsumedM365SendApproval(consumed, { connectionId: CONNECTION, args }, USER))
  assert.equal(await hasConsumedM365SendApproval(consumed, { connectionId: SPACE, args }, USER), false)

  for (const change of [
    { accountId: SPACE }, { to: ['other@example.test'] }, { cc: [] }, { bcc: [] },
    { subject: 'Revised' }, { body: 'Different' }, { format: 'rich' },
    { attachmentIds: [] }, { documentIds: [] }, { forwardedAttachments: [{ ...forwarded, attachmentIndex: 1 }] },
    { inReplyTo: 'different' }, { replyToThreadId: 'different' }, { draftId: PROJECT },
  ]) {
    const changed = { ...args, ...change }
    await assert.rejects(resume(changed), M365ApprovalResumeError)
    await assert.rejects(runM365SendTool(consumed, changed), /Explicit human approval is required/)
  }
  await assert.rejects(resume({ ...args, bodyFormat: 'html' }), M365ApprovalResumeError)
  await assert.rejects(resume({ ...args, body: undefined }), M365ApprovalResumeError)
  const { context: switched } = await makeContext({ approval, approvedArgs: { ...frozen.args, accountId: SPACE } })
  await assert.rejects(resolveFrozenM365SendApproval(switched.prisma, run, switched.actorContext, message),
    M365ApprovalResumeError)
  const { context: legacy } = await makeContext({ approval, approvedArgs: { mode: 'direct', ...message } })
  await assert.rejects(resolveFrozenM365SendApproval(legacy.prisma, run, legacy.actorContext, args),
    M365ApprovalResumeError)
  const { context: unavailable } = await makeContext({ approval, approvedArgs: frozen.args, scopes: [] })
  await assert.rejects(resolveFrozenM365SendApproval(unavailable.prisma, run, unavailable.actorContext, message),
    M365ApprovalResumeError)
})
