import assert from 'node:assert/strict'
import test from 'node:test'

import { GmailApiError, type FetchLike, type FetchResponse } from '@nessie/comms-google'
import { GOOGLE_FILE_TOOL_DEFINITIONS } from '@nessie/runtime'
import { parseOrganizationId } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import {
  runGoogleDocsAppendTool,
  runGoogleDocsCreateTool,
  runGoogleDocsReadTool,
  runGoogleSlidesReadTool,
} from './google-docs-tools.js'
import {
  runGoogleDriveFileInfoTool,
  runGoogleDriveFileReadTool,
  runGoogleDriveFileSaveTool,
  runGoogleDriveSearchTool,
} from './google-drive-tools.js'
import { explainGoogleFileError, type GoogleFileToolDependencies } from './google-file-common.js'
import { runGoogleSheetsAppendTool, runGoogleSheetsReadTool, runGoogleSheetsUpdateTool } from './google-sheets-tools.js'

/**
 * The Drive, Docs, Sheets and Slides handlers over Google's documented
 * responses. The credential is a stand-in here; the real coordinator's refusal
 * is exercised in `google-access.test.ts`.
 */

const ORGANIZATION = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const OWNER_SCOPE = { scopeId: USER, scopeType: 'user' }
const FILE = '1AbCdEfGhIjKlMnOp'

const makeContext = () => {
  const consumed: Array<{ scopeId: string; scopeType: string }> = []
  const context = {
    agentId: 'agent-1',
    agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: USER, actorType: 'user', roles: [] },
      actionContext: { effectiveUserId: USER, purpose: 'chat', requestId: 'test' },
      tenant: { organizationId: parseOrganizationId(ORGANIZATION) },
    },
    channel: { id: 'channel-1', organizationId: parseOrganizationId(ORGANIZATION), owningTeamId: 'team-1' },
    consumedSources: { add: (source: { scopeId: string; scopeType: string }) => consumed.push(source) },
    prisma: {},
    realtimeTransport: {},
    run: { id: 'run-1', messageId: 'message-1', threadId: 'thread-1' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { consumed, context }
}

const json = (value: unknown, status = 200): FetchResponse => ({
  ok: status < 300, status, json: async () => value, text: async () => JSON.stringify(value),
})
const raw = (text: string): FetchResponse => ({ ok: true, status: 200, json: async () => ({}), text: async () => text })

/**
 * A Google stand-in answering by path. It refuses to answer before the
 * owner's scope is in the run's sink: a read must restrict its reply first.
 */
const google = (consumed: unknown[], answer: (url: URL, method?: string) => FetchResponse) => {
  const calls: Array<{ body?: string; method?: string; url: URL }> = []
  const fetchImpl: FetchLike = async (input, init) => {
    assert.deepEqual(consumed, [OWNER_SCOPE], 'the owner is recorded before Google is asked')
    const url = new URL(input)
    calls.push({ body: init?.body, method: init?.method, url })
    return answer(url, init?.method)
  }
  return { calls, fetchImpl }
}

const deps = (fetchImpl: FetchLike, capabilities: string[]): GoogleFileToolDependencies => ({
  credentialFor: async (_context, capabilityId, userId) => {
    assert.equal(userId, USER)
    capabilities.push(capabilityId)
    return { credential: { accessToken: 'access-token' }, ownerUserId: USER } as never
  },
  fetchImpl,
})

const DOC = { mimeType: 'application/vnd.google-apps.document', id: FILE, name: 'Plan' }
const answerEverything = (url: URL): FetchResponse => {
  if (url.pathname.endsWith('/export')) return raw('Plan text')
  if (url.pathname === '/drive/v3/files') return json({ files: [DOC] })
  if (url.pathname.startsWith('/drive/v3/files/')) return json(DOC)
  if (url.pathname.startsWith('/v1/documents/') && url.pathname.endsWith(':batchUpdate')) return json({})
  if (url.pathname === '/v1/documents') return json({ documentId: 'new-doc-1234567890' })
  if (url.pathname.startsWith('/v1/documents/')) {
    return json({ title: 'Plan', body: { content: [{ paragraph: { elements: [{ textRun: { content: 'Hello\n' } }] } }] } })
  }
  if (url.pathname.startsWith('/v1/presentations/')) return json({ title: 'Deck', slides: [] })
  if (url.pathname.includes('/values/')) return json({ updates: {}, range: 'A1:B2', values: [['a', 'b']] })
  return json({ properties: { title: 'Sheet' }, sheets: [] })
}

type Run = (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  dependencies: GoogleFileToolDependencies,
) => Promise<ToolExecutionResult>
const CASES: Array<[string, Run, Record<string, unknown>]> = [
  ['google_drive_search', runGoogleDriveSearchTool, { text: 'plan' }],
  ['google_drive_file_info', runGoogleDriveFileInfoTool, { file: FILE }],
  ['google_drive_file_read', runGoogleDriveFileReadTool, { file: FILE }],
  ['google_docs_read', runGoogleDocsReadTool, { document: `https://docs.google.com/document/d/${FILE}/edit` }],
  ['google_docs_create', runGoogleDocsCreateTool, { title: 'Notes', text: 'First line' }],
  ['google_docs_append', runGoogleDocsAppendTool, { document: FILE, text: 'Next steps' }],
  ['google_sheets_read', runGoogleSheetsReadTool, { spreadsheet: FILE }],
  ['google_sheets_append', runGoogleSheetsAppendTool, { spreadsheet: FILE, range: 'A:B', rows: [['x', 1]] }],
  ['google_sheets_update', runGoogleSheetsUpdateTool, { spreadsheet: FILE, range: 'A1:B1', rows: [['x', 1]] }],
  ['google_slides_read', runGoogleSlidesReadTool, { presentation: FILE }],
]

test('every handler asks for exactly the capability its definition declares, and records the owner first', async () => {
  for (const [toolId, run, input] of CASES) {
    const { consumed, context } = makeContext()
    const capabilities: string[] = []
    const { calls, fetchImpl } = google(consumed, answerEverything)
    await run(context, input, deps(fetchImpl, capabilities))
    const declared = GOOGLE_FILE_TOOL_DEFINITIONS.find((tool) => tool.id === toolId)?.googleCapability
    assert.deepEqual(capabilities, [declared], toolId)
    assert.ok(calls.length > 0, `${toolId} reached Google`)
    assert.deepEqual(consumed, [OWNER_SCOPE], toolId)
  }
})

test('a Google Doc in Drive is exported as text and read one range at a time', async () => {
  const { consumed, context } = makeContext()
  const { calls, fetchImpl } = google(consumed, (url) => url.pathname.endsWith('/export')
    ? raw('abcdefghij') : json(DOC))

  const result = await runGoogleDriveFileReadTool(context, { file: FILE, limit: 4, offset: 2 }, deps(fetchImpl, []))

  assert.equal(calls[1]?.url.searchParams.get('mimeType'), 'text/plain')
  assert.equal(result.outputPreview, `fileId=${FILE}\nname=Plan\nmime=application/vnd.google-apps.document\n`
    + 'sizeBytes=unknown\ncontent (offset=2, characters=4, more available; continue with offset=6):\ncdef')
})

test('an image or an oversized file is answered from its details, before any download', async () => {
  for (const [file, expected] of [
    [{ id: FILE, mimeType: 'image/png', name: 'logo.png', size: '2048' }, 'content=(binary file; metadata only)'],
    [{ id: FILE, mimeType: 'application/pdf', name: 'Huge.pdf', size: String(30 * 1024 * 1024) },
      'content=(larger than 20971520 bytes; open it in Google Drive)'],
  ] as const) {
    const { consumed, context } = makeContext()
    const { calls, fetchImpl } = google(consumed, () => json(file))
    const result = await runGoogleDriveFileReadTool(context, { file: FILE }, deps(fetchImpl, []))
    assert.equal(calls.length, 1, 'details only')
    assert.ok(result.outputPreview.endsWith(expected), result.outputPreview)
  }
})

test('an uploaded text file is read as it is', async () => {
  const { consumed, context } = makeContext()
  const { calls, fetchImpl } = google(consumed, (url) => url.searchParams.get('alt') === 'media'
    ? raw('line one\nline two') : json({ id: FILE, mimeType: 'text/markdown', name: 'notes.md' }))

  const result = await runGoogleDriveFileReadTool(context, { file: FILE }, deps(fetchImpl, []))

  assert.equal(calls[1]?.url.searchParams.get('alt'), 'media')
  assert.equal(result.outputPreview, `fileId=${FILE}\nname=notes.md\nmime=text/markdown\nsizeBytes=unknown\n`
    + 'content:\nline one\nline two')
})

test('saving refuses a Google file, a file its owner will not let out, and one over 25 MiB — before any download', async () => {
  for (const [file, expected] of [
    [DOC, /is a Google file, not an uploaded one/],
    [{ capabilities: { canDownload: false }, id: FILE, mimeType: 'application/pdf', name: 'Locked.pdf' }, /does not allow it to be downloaded/],
    [{ id: FILE, mimeType: 'application/pdf', name: 'Huge.pdf', size: String(30 * 1024 * 1024) }, /larger than 25 MiB/],
  ] as const) {
    const { consumed, context } = makeContext()
    const { calls, fetchImpl } = google(consumed, () => json(file))
    await assert.rejects(runGoogleDriveFileSaveTool(context, { file: FILE }, deps(fetchImpl, [])), expected)
    assert.equal(calls.length, 1, 'details only, never the bytes')
  }
})

test('a write larger than one approval card can show is refused before Google is asked', async () => {
  const { context } = makeContext()
  const capabilities: string[] = []
  const tooMany = Array.from({ length: 101 }, () => Array.from({ length: 20 }, () => 'x'))
  await assert.rejects(runGoogleSheetsAppendTool(context, { spreadsheet: FILE, range: 'A:T', rows: tooMany },
    deps(async () => assert.fail('no request'), capabilities)))
  await assert.rejects(runGoogleDocsAppendTool(context, { document: FILE, text: 'x'.repeat(20_001) },
    deps(async () => assert.fail('no request'), capabilities)))
  assert.deepEqual(capabilities, [])
})

test('a link that is not a Google file is refused in words, before any credential is loaded', async () => {
  const { context } = makeContext()
  const capabilities: string[] = []
  await assert.rejects(
    runGoogleDocsReadTool(context, { document: 'https://example.com/document/d/1AbCdEfGhIjKlMnOp' },
      deps(async () => assert.fail('no request'), capabilities)),
    /That is not a link to a Google Doc or a Google file ID/,
  )
  assert.deepEqual(capabilities, [])
})

test('Google’s refusals become words a person can act on, never Google’s prose', async () => {
  const { context } = makeContext()
  const scope = { capabilityId: 'sheets.write', ownerUserId: USER, product: 'sheets' } as const
  const refusal = (status: number, code?: string, scopeMissing = false) =>
    explainGoogleFileError(context, scope, new GmailApiError({ code, operation: 'x', reason: 'Google says: secret detail',
      retryable: false, scopeMissing, status }))
  await assert.rejects(refusal(403, 'SERVICE_DISABLED'), /Google Sheets is not switched on for this Nessie installation/)
  await assert.rejects(refusal(404), /I cannot find that file, or this Google account cannot open it/)
  await assert.rejects(refusal(403, 'PERMISSION_DENIED'), /cannot do that with this file/)
  // A missing scope asks for the permission; with no run context it points at the settings page.
  await assert.rejects(refusal(403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', true),
    new RegExp('^Error: I need permission to add and change rows in your Google Sheets before I can do that\\. '
      + 'Open \\[Google settings\\]\\(/settings/google\\)'))
  await assert.rejects(refusal(500), (error: unknown) => error instanceof Error && !error.message.includes('secret detail'))
})
