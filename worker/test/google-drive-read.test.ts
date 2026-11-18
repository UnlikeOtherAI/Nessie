import assert from 'node:assert/strict'
import test from 'node:test'

import type { FetchLike, FetchResponse } from '@nessie/comms-google'
import { parseOrganizationId } from '@nessie/schemas'

import { runGoogleDriveFileReadTool } from '../src/run/pa-tools/google-drive-tools.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'
import { buildPdf } from './pdf-fixture.js'

/**
 * A PDF in Drive reads through the one document reader `attachment_read` and
 * the OneDrive and SharePoint reads share: downloaded within the direct-read
 * bound, read page by page, never stored. Google is a stand-in answering its
 * documented responses.
 */

const USER = '22222222-2222-4222-8222-222222222222'
const FILE = '1DriveFileContract'

const streamed = (value: Buffer): FetchResponse => {
  let sent = false
  return {
    ok: true, status: 200, json: async () => ({}), text: async () => value.toString('latin1'),
    body: { getReader: () => ({ read: async () => {
      if (sent) return { done: true }
      sent = true
      return { done: false, value: new Uint8Array(value) }
    } }) },
  }
}

test('a PDF in Drive is read page by page through the shared document reader, and nothing is stored', async () => {
  const consumed: Array<{ scopeId: string; scopeType: string }> = []
  const context = {
    agentId: 'agent-1', agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: USER, actorType: 'user', roles: [] },
      actionContext: { effectiveUserId: USER, purpose: 'chat', requestId: 'test' },
      tenant: { organizationId: parseOrganizationId('11111111-1111-4111-8111-111111111111') },
    },
    channel: { id: 'channel-1', organizationId: '11111111-1111-4111-8111-111111111111', owningTeamId: 'team-1' },
    consumedSources: { add: (source: { scopeId: string; scopeType: string }) => consumed.push(source) },
    prisma: {}, realtimeTransport: {}, run: { id: 'run-1', messageId: 'message-1', threadId: 'thread-1' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  const pdf = buildPdf(['Supply contract 2027', 'Signed by both parties'])
  const asked: string[] = []
  const fetchImpl: FetchLike = async (input) => {
    const url = new URL(input)
    asked.push(url.searchParams.get('alt') ?? 'details')
    if (url.searchParams.get('alt') === 'media') return streamed(pdf)
    const details = { id: FILE, mimeType: 'application/pdf', name: 'Contract.pdf', size: String(pdf.length) }
    return { ok: true, status: 200, json: async () => details, text: async () => JSON.stringify(details) }
  }

  const result = await runGoogleDriveFileReadTool(context, { file: FILE }, {
    credentialFor: async () => ({ credential: { accessToken: 'access-token' }, ownerUserId: USER }) as never,
    fetchImpl,
  })

  assert.deepEqual(asked, ['details', 'media'])
  assert.match(result.outputPreview, /^fileId=1DriveFileContract\nname=Contract\.pdf\nmime=application\/pdf\n/)
  assert.match(result.outputPreview, /--- page 1 ---\nSupply contract 2027/)
  assert.deepEqual(consumed, [{ scopeId: USER, scopeType: 'user' }])
})
