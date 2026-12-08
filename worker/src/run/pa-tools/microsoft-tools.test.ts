import assert from 'node:assert/strict'
import test from 'node:test'

import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import type { FetchLike } from '@nessie/comms-microsoft'
import { MICROSOFT_TOOL_DEFINITIONS, STRUCTURALLY_APPROVAL_GATED_TOOL_IDS } from '@nessie/runtime'
import { parseOrganizationId } from '@nessie/schemas'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { TICKET_WORK_PERSON_TOOL_IDS } from '../execute/ticket-work-setup.js'
import { applyToolStandingConsent } from '../execute/tool-standing-consent.js'
import { MICROSOFT_TOOL_HANDLER_IDS } from '../microsoft-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runExcelRangeUpdateTool } from './excel-tools.js'
import { runOneDriveFileReadTool } from './microsoft-file-tools.js'
import { runTeamsChatReadTool, runTeamsChatSendTool } from './teams-tools.js'

/**
 * The three guards every Microsoft 365 tool carries: the credential
 * chokepoint fails closed before Graph is called, every write is a structural
 * approval, and every read stamps the owner's scope on the run before the
 * answer can leave it. Graph is a stand-in answering Microsoft's documented
 * shapes; nothing reaches Microsoft.
 */

const ORGANIZATION = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const AGENT = '33333333-3333-4333-8333-333333333333'
const CHANNEL = '44444444-4444-4444-8444-444444444444'
const CONNECTION = '77777777-7777-4777-8777-777777777777'
const TEAM = '99999999-9999-4999-8999-999999999999'
const OWNER_SCOPE = { scopeId: USER, scopeType: 'user' }

const withAuthSecret = async (work: () => Promise<void>) => {
  const original = process.env.NESSIE_AUTH_SECRET
  process.env.NESSIE_AUTH_SECRET = 'microsoft-tools-test-secret'
  try {
    await work()
  } finally {
    if (original === undefined) delete process.env.NESSIE_AUTH_SECRET
    else process.env.NESSIE_AUTH_SECRET = original
  }
}

type Connection = { grantedScopes: string[]; disabledCapabilities?: string[] }

/** A run in the owner's own assistant DM (no run context: the words carry the remedy). */
const makeContext = (connections: Connection[]) => {
  const sink = createConsumedSourceSink()
  const marked: string[] = []
  const rows = connections.map((connection, index) => ({
    id: index === 0 ? CONNECTION : `${CONNECTION.slice(0, -1)}${index}`,
    status: 'active',
    grantedScopes: connection.grantedScopes,
    disabledCapabilities: connection.disabledCapabilities ?? [],
  }))
  const prisma = {
    // The owner's health alert (recordCommsConnectionHealth): this fake claims no change.
    $queryRaw: async () => [],
    commsConnection: {
      findMany: async () => rows,
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = rows.find((entry) => entry.id === where.id)
        if (!row) return null
        return {
          ...row,
          externalTenantId: 'tenant',
          externalUserId: 'alex@contoso.example',
          organizationId: ORGANIZATION,
          ownerUserId: USER,
          provider: 'microsoft',
          credential: {
            accessTokenCiphertext: sealSecret(resolveWorkerAtRestKeyRing(), 'graph-access-token',
              AT_REST_SECRET_PURPOSE.commsCredential),
            refreshTokenCiphertext: null,
            expiresAt: new Date(Date.now() + 3_600_000),
            updatedAt: new Date(),
          },
        }
      },
      updateMany: async ({ where }: { where: { id: string } }) => {
        marked.push(where.id)
        return { count: 1 }
      },
    },
  }
  const context = {
    agentId: AGENT,
    agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: USER, actorType: 'user', roles: [] },
      actionContext: { effectiveUserId: USER, purpose: 'chat', requestId: 'test' },
      tenant: { organizationId: parseOrganizationId(ORGANIZATION), teamId: TEAM },
    },
    channel: { id: CHANNEL, organizationId: parseOrganizationId(ORGANIZATION), teamId: TEAM },
    consumedSources: sink,
    prisma,
    run: { id: 'run-1', messageId: 'message-1', principalUserId: null, threadId: 'thread-1' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { consumed: () => sink.list(), context, marked }
}

const graph = (answer: (url: string) => { status?: number; body?: unknown; bytes?: Uint8Array }) => {
  const calls: Array<{ url: string; authorization?: string }> = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, authorization: init?.headers?.authorization })
    const { status = 200, body = {}, bytes } = answer(url)
    return {
      ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body),
      ...(bytes ? { bytes: async () => bytes } : {}),
    }
  }
  return { calls, fetch }
}

const rejectionOf = async (call: Promise<unknown>): Promise<string> => {
  try {
    await call
  } catch (error) {
    assert.ok(error instanceof Error)
    return error.message
  }
  assert.fail('the tool should have refused')
}

const CHAT_PAGE = { value: [{ id: 'm1', messageType: 'message', createdDateTime: '2026-11-17T08:00:00Z',
  from: { user: { displayName: 'Sam' } }, body: { contentType: 'text', content: 'Budget is approved' } }] }

test('every Microsoft tool declares its capability, its category and a handler', () => {
  assert.equal(MICROSOFT_TOOL_DEFINITIONS.length, 26)
  assert.deepEqual([...MICROSOFT_TOOL_HANDLER_IDS].sort(), MICROSOFT_TOOL_DEFINITIONS.map(({ id }) => id).sort())
  for (const tool of MICROSOFT_TOOL_DEFINITIONS) {
    assert.ok(tool.microsoftCapability, `${tool.id} names no capability`)
    assert.equal(tool.requiresExplicitGrant, true, `${tool.id} is not an explicit grant`)
    assert.ok(['email-calendar', 'files', 'spreadsheets'].includes(tool.category), tool.id)
    // Its own family prefix keeps it out of Google's `calendar_` standing grants.
    assert.equal(tool.id.startsWith('calendar_'), false)
    // A ticket's unattended work never reaches a person's Microsoft account.
    assert.equal(TICKET_WORK_PERSON_TOOL_IDS.has(tool.id), true, `${tool.id} reaches ticket work`)
  }
})

const APPROVAL_GATED_WRITES = [
  'teams_chat_message_send',
  'teams_channel_message_send',
  'excel_rows_append',
  'excel_range_update',
  'm365_send',
]
const NON_APPROVAL_WRITES = ['m365_attachment_save', 'm365_organise', 'm365_compose']

test('every approval-gated Microsoft write requires approval, while reads and compose/organise/save do not', async () => {
  const writes = MICROSOFT_TOOL_DEFINITIONS.filter((tool) => !tool.safe).map(({ id }) => id)
  assert.deepEqual(writes.sort(), [...APPROVAL_GATED_WRITES, ...NON_APPROVAL_WRITES].sort())
  for (const tool of MICROSOFT_TOOL_DEFINITIONS) {
    assert.equal(
      STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(tool.id),
      APPROVAL_GATED_WRITES.includes(tool.id),
      tool.id,
    )
  }
  const { context } = makeContext([])
  const decide = (toolName: string) => applyToolStandingConsent({
    prisma: {} as never,
    context: { agent: { id: AGENT }, channel: { organizationId: ORGANIZATION } } as never,
    toolActorContext: context.actorContext,
    auth: {} as never,
    toolName,
    args: { chatId: 'c', text: 'hello' },
    rawPolicyDecision: { allowed: true } as never,
    verifiedApprovalId: undefined,
  })
  for (const toolName of APPROVAL_GATED_WRITES) {
    const { policyDecision } = await decide(toolName)
    assert.equal(policyDecision.allowed, false, `${toolName} ran without an approval`)
    assert.equal((policyDecision as { reason?: string }).reason, 'approval_required')
  }
  assert.equal((await decide('teams_chat_messages_read')).policyDecision.allowed, true)
  assert.equal((await decide('m365_search')).policyDecision.allowed, true)
  assert.equal((await decide('m365_organise')).policyDecision.allowed, true)
  assert.equal((await decide('m365_compose')).policyDecision.allowed, true)
})

test('with no Microsoft account the tool asks to connect and never calls Graph', () => withAuthSecret(async () => {
  const { consumed, context } = makeContext([])
  const stub = graph(() => ({ body: CHAT_PAGE }))
  const message = await rejectionOf(runTeamsChatReadTool(context, { chatId: 'chat-1' }, { fetch: stub.fetch }))
  assert.match(message, /^Connect your Microsoft account so I can read your Teams chats\./)
  assert.match(message, /\/admin\/apps\/integrations\/microsoft-365/)
  assert.deepEqual(stub.calls, [])
  assert.deepEqual(consumed(), [OWNER_SCOPE])
}))

test('a mail-only account asks for the Teams permission and never calls Graph', () => withAuthSecret(async () => {
  const { context } = makeContext([{ grantedScopes: ['Mail.Read', 'User.Read'] }])
  const stub = graph(() => ({ body: CHAT_PAGE }))
  const message = await rejectionOf(runTeamsChatReadTool(context, { chatId: 'chat-1' }, { fetch: stub.fetch }))
  assert.match(message, /^I need permission to read your Teams chats before I can do that\./)
  assert.deepEqual(stub.calls, [])
}))

test('a blocked permission is refused although Microsoft granted it', () => withAuthSecret(async () => {
  const { context } = makeContext([{ grantedScopes: ['ChatMessage.Send'], disabledCapabilities: ['teams.chats.send'] }])
  const stub = graph(() => ({ status: 201, body: { id: 'm2' } }))
  const message = await rejectionOf(runTeamsChatSendTool(context, { chatId: 'chat-1', text: 'hi' }, { fetch: stub.fetch }))
  assert.match(message, /switched off "send Teams chat messages as you"/)
  assert.deepEqual(stub.calls, [])
}))

test('a read stamps the owner’s scope on the run and returns the messages', () => withAuthSecret(async () => {
  const { consumed, context } = makeContext([{ grantedScopes: ['Chat.Read'] }])
  const stub = graph(() => ({ body: CHAT_PAGE }))
  const result = await runTeamsChatReadTool(context, { chatId: 'chat-1' }, { fetch: stub.fetch })
  assert.deepEqual(consumed(), [OWNER_SCOPE])
  assert.match(result.outputPreview, /Budget is approved/)
  assert.equal(stub.calls[0]?.authorization, 'Bearer graph-access-token')
}))

test('a read that Graph refuses still stamps the owner’s scope, and a dead token is marked', () => withAuthSecret(async () => {
  const { consumed, context, marked } = makeContext([{ grantedScopes: ['Chat.Read'] }])
  const stub = graph(() => ({ status: 401, body: { error: { code: 'InvalidAuthenticationToken' } } }))
  const message = await rejectionOf(runTeamsChatReadTool(context, { chatId: 'chat-1' }, { fetch: stub.fetch }))
  assert.match(message, /sign in with Microsoft again/)
  assert.deepEqual(consumed(), [OWNER_SCOPE])
  assert.deepEqual(marked, [CONNECTION])
}))

test('a OneDrive file is read as text through the shared reader, without the token at the download host', () =>
  withAuthSecret(async () => {
    const { consumed, context } = makeContext([{ grantedScopes: ['Files.Read'] }])
    const stub = graph((url) => url.startsWith('https://graph.microsoft.com/')
      ? { body: { id: '01X', name: 'notes.txt', size: 12, file: { mimeType: 'text/plain' },
        '@microsoft.graph.downloadUrl': 'https://contoso-my.sharepoint.com/download.aspx?t=1' } }
      : { bytes: new TextEncoder().encode('Agenda: Q4') })
    const result = await runOneDriveFileReadTool(context, { itemId: '01X' }, { fetch: stub.fetch })
    assert.match(result.outputPreview, /name=notes\.txt/)
    assert.match(result.outputPreview, /Agenda: Q4/)
    assert.equal(stub.calls[1]?.authorization, undefined)
    assert.deepEqual(consumed(), [OWNER_SCOPE])
  }))

test('an oversized OneDrive file is refused before a byte is downloaded', () => withAuthSecret(async () => {
  const { context } = makeContext([{ grantedScopes: ['Files.Read'] }])
  const stub = graph(() => ({ body: { id: '01X', name: 'big.pdf', size: 500 * 1024 * 1024,
    file: { mimeType: 'application/pdf' }, '@microsoft.graph.downloadUrl': 'https://contoso-my.sharepoint.com/d' } }))
  const result = await runOneDriveFileReadTool(context, { itemId: '01X' }, { fetch: stub.fetch })
  assert.match(result.outputPreview, /larger than/)
  assert.equal(stub.calls.length, 1)
}))

test('an Excel update whose values do not fill the range is refused before any account is read', () =>
  withAuthSecret(async () => {
    const { context } = makeContext([{ grantedScopes: ['Files.ReadWrite'] }])
    const stub = graph(() => ({ body: {} }))
    await assert.rejects(runExcelRangeUpdateTool(context, {
      itemId: '01X', worksheet: 'Sheet1', range: 'A1:B2', values: [['a', 'b']],
    }, { fetch: stub.fetch }), /fill the range exactly/)
    assert.deepEqual(stub.calls, [])
  }))
