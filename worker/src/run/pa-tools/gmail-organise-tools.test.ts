import assert from 'node:assert/strict'
import test from 'node:test'

import { GoogleResponseTooLargeError, type GmailMessageDetail } from '@nessie/comms-google'
import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import { parseOrganizationId } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import {
  runGmailAttachmentSaveTool,
  runGmailLabelsListTool,
  runGmailOrganiseTool,
} from './gmail-organise-tools.js'
import { explainGoogleFailure } from './google-access.js'

const ORGANIZATION = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const TEAM = '44444444-4444-4444-8444-444444444444'

const makeContext = (
  prisma: Record<string, unknown> = {},
  effectiveUserId: string | null = USER,
) => {
  const consumed = createConsumedSourceSink()
  const context = {
    agentId: 'agent-1',
    agentKind: 'personal_assistant',
    actorContext: {
      actor: {
        actorId: USER,
        actorType: effectiveUserId ? 'user' : 'agent',
        roles: [],
      },
      actionContext: { effectiveUserId, purpose: 'chat', requestId: 'test' },
      tenant: { organizationId: parseOrganizationId(ORGANIZATION), teamId: TEAM },
    },
    channel: { id: 'channel-1', organizationId: parseOrganizationId(ORGANIZATION), owningTeamId: TEAM },
    consumedSources: consumed,
    prisma: {
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      user: { findUnique: async () => ({ uoaSub: null }) },
      team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
      teamMember: { findUnique: async () => ({ id: TEAM }) },
      organizationMember: { findFirst: async () => ({ id: USER }) },
      operationReceipt: {
        findFirst: async (query: { where: Record<string, unknown> }) => {
          if (query.where.scopeKind === 'gmail_mailbox_agent_access') return { scopeId: credential.id }
          return null
        },
        findMany: async (query: { where: Record<string, unknown> }) => {
          if (query.where.scopeKind === 'gmail_mailbox_agent_access') return [{ scopeId: credential.id }]
          return []
        },
      },
      commsConnection: { findFirst: async (query: { where: Record<string, unknown> }) => {
        assert.deepEqual(query.where, { id: credential.id, organizationId: ORGANIZATION, teamId: TEAM,
          ownerUserId: USER, provider: 'google', status: 'active' })
        return { id: credential.id, ownerUserId: USER, disabledCapabilities: [],
          grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'] }
      } },
      ...prisma,
    },
    realtimeTransport: {},
    run: { id: 'run-1', messageId: 'message-1', threadId: 'thread-1' },
    toolCallId: null,
  } as unknown as BuiltinToolRuntimeContext
  return { consumed, context }
}

const credential = {
  id: 'connection-1',
  credential: { accessToken: 'access-token' },
  externalUserId: 'person@example.com',
  ownerUserId: USER,
}

test('lists labels through gmail.read and records the mailbox owner', async () => {
  const { consumed, context } = makeContext()
  const capabilities: string[] = []
  const dependencies: NonNullable<Parameters<typeof runGmailLabelsListTool>[2]> = {
    credentialFor: async (_context, capabilityId) => {
      capabilities.push(capabilityId)
      return credential as never
    },
    listGmailLabels: async (_fetch, token) => {
      assert.equal(token, 'access-token')
      return [{ id: 'Label_123', name: 'Receipts', type: 'user' }]
    },
  }

  const result = await runGmailLabelsListTool(context, {}, dependencies)

  assert.deepEqual(capabilities, ['gmail.read'])
  assert.deepEqual(consumed.list(), [{ scopeId: USER, scopeType: 'user' }])
  assert.match(result.outputPreview, /Receipts/)
})

test('applies labels and archives through one gmail.modify mutation', async () => {
  const { consumed, context } = makeContext()
  const calls: Array<{ addLabelIds?: string[]; removeLabelIds?: string[]; threadId: string }> = []
  const capabilities: string[] = []
  const dependencies: NonNullable<Parameters<typeof runGmailOrganiseTool>[2]> = {
    credentialFor: async (_context, capabilityId, userId) => {
      capabilities.push(capabilityId)
      assert.equal(userId, USER)
      return credential as never
    },
    modifyGmailThread: async (_fetch, token, input) => {
      assert.equal(token, 'access-token')
      calls.push(input)
    },
  }

  const result = await runGmailOrganiseTool(context, {
    addLabelIds: ['STARRED'],
    archive: true,
    removeLabelIds: ['Label_123'],
    threadId: 'thread-123',
  }, dependencies)

  assert.deepEqual(capabilities, ['gmail.modify'])
  assert.deepEqual(calls, [{
    addLabelIds: ['STARRED'],
    removeLabelIds: ['Label_123', 'INBOX'],
    threadId: 'thread-123',
  }])
  assert.deepEqual(consumed.list(), [{ scopeId: USER, scopeType: 'user' }])
  assert.equal(result.outputPreview, JSON.stringify({
    threadId: 'thread-123',
    applied: ['STARRED'],
    removed: ['Label_123', 'INBOX'],
    trashed: false,
  }))
})

test('restores INBOX when unarchiving', async () => {
  const { context } = makeContext()
  let mutation: { addLabelIds?: string[]; removeLabelIds?: string[]; threadId: string } | undefined

  await runGmailOrganiseTool(context, { archive: false, threadId: 'thread-123' }, {
    credentialFor: async () => credential as never,
    modifyGmailThread: async (_fetch, _token, input) => { mutation = input },
  })

  assert.deepEqual(mutation, {
    addLabelIds: ['INBOX'],
    removeLabelIds: [],
    threadId: 'thread-123',
  })
})

test('refuses a gmail.read-only connection and requests gmail.modify', async () => {
  const originalSecret = process.env.NESSIE_AUTH_SECRET
  process.env.NESSIE_AUTH_SECRET = 'gmail-organise-test-secret'
  let credentialQuery: Record<string, unknown> | undefined
  const { consumed, context } = makeContext({
    commsConnection: {
      findMany: async (input: { where: Record<string, unknown>; select: unknown }) => {
        credentialQuery = input.where
        return [{
          disabledCapabilities: [],
          grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
          id: 'connection-1',
          status: 'active',
        }]
      },
    },
    thread: { findUnique: async () => null },
  })

  try {
    await assert.rejects(
      runGmailOrganiseTool(context, { archive: true, threadId: 'thread-123' }),
      /permission to organise your email/i,
    )
  } finally {
    if (originalSecret === undefined) delete process.env.NESSIE_AUTH_SECRET
    else process.env.NESSIE_AUTH_SECRET = originalSecret
  }

  assert.deepEqual(credentialQuery, {
    id: { in: ['connection-1'] },
    organizationId: ORGANIZATION,
    ownerUserId: USER,
    provider: 'google',
    status: { not: 'disconnected' },
    // Only an account connected in the run's team.
    teamId: TEAM,
  })
  assert.deepEqual(consumed.list(), [{ scopeId: USER, scopeType: 'user' }])
})

test('does not expose unexpected Google failures as grant-card errors', async () => {
  const { context } = makeContext()
  for (const failure of [null, undefined, new Error('provider detail')]) {
    await assert.rejects(
      explainGoogleFailure(context, 'gmail.modify', USER, failure),
      (error: unknown) => error instanceof Error
        && error.message === 'Google request failed.',
    )
  }
})

test('does not call Gmail for a run without an acting mailbox owner', async () => {
  const { context } = makeContext({}, null)
  let called = false

  await assert.rejects(
    runGmailOrganiseTool(context, { archive: true, threadId: 'thread-123' }, {
      credentialFor: async () => {
        called = true
        return credential as never
      },
    }),
    /only reach your Google account when a person asks/i,
  )
  assert.equal(called, false)
})

test('preserves a Gmail provider failure instead of reporting success', async () => {
  const { context } = makeContext()

  await assert.rejects(
    runGmailOrganiseTool(context, { archive: true, threadId: 'thread-123' }, {
      credentialFor: async () => credential as never,
      modifyGmailThread: async () => { throw new Error('Google rejected labels') },
    }),
    /Google rejected labels/,
  )
})

// Saving an attachment. What it stores is pinned against real rows in
// `test/db/attachment-evidence.test.ts`; these are the refusals that stop it
// before anything reaches storage.

const receiptMessage = (attachments: GmailMessageDetail['attachments']): GmailMessageDetail => ({
  attachments,
  body: 'Thanks for your order.',
  cc: [],
  from: 'shop@example.com',
  messageId: 'message-1',
  receivedAt: '2026-10-01T09:00:00.000Z',
  subject: 'Your receipt',
  threadId: 'thread-1',
  to: ['person@example.com'],
})

test('refuses an attachment over 25 MiB from its listed size, before fetching a byte', async () => {
  const { consumed, context } = makeContext()
  const capabilities: string[] = []
  let fetched = false

  await assert.rejects(
    runGmailAttachmentSaveTool(context, { attachmentId: 'att-big', messageId: 'message-1' }, {
      credentialFor: async (_context, capabilityId) => {
        capabilities.push(capabilityId)
        return credential as never
      },
      getGmailAttachment: async () => {
        fetched = true
        return Buffer.alloc(0)
      },
      getGmailMessage: async () => receiptMessage([{
        attachmentId: 'att-big', filename: 'scan.pdf', mimeType: 'application/pdf', sizeBytes: 30 * 1024 * 1024,
      }]),
    }),
    /That attachment is 31457280 bytes; a file saved from mail may be at most 26214400 bytes \(25 MiB\)/,
  )
  assert.equal(fetched, false)
  assert.deepEqual(capabilities, ['gmail.read'])
  // A read of the mailbox: its owner is stamped before anything was fetched.
  assert.deepEqual(consumed.list(), [{ scopeId: USER, scopeType: 'user' }])
})

test('asks Gmail for at most 25 MiB, and says so when the response outgrows it', async () => {
  const { context } = makeContext()
  let askedFor: number | undefined

  await assert.rejects(
    runGmailAttachmentSaveTool(context, { attachmentId: 'att-reminted', messageId: 'message-1' }, {
      credentialFor: async () => credential as never,
      getGmailAttachment: async (_fetch, token, input) => {
        assert.equal(token, 'access-token')
        askedFor = input.maxBytes
        throw new GoogleResponseTooLargeError('attachments.get', input.maxBytes ?? 0)
      },
      getGmailMessage: async () => receiptMessage([{
        attachmentId: 'att-listed', filename: 'scan.pdf', mimeType: 'application/pdf', sizeBytes: 40 * 1024 * 1024,
      }]),
    }),
    /That attachment is larger than 25 MiB; a file saved from mail may be at most 26214400 bytes/,
  )
  assert.equal(askedFor, 25 * 1024 * 1024)
})

test('an id the listing does not hold is matched by size, and refused when no listed file has it', async () => {
  const { context } = makeContext()

  await assert.rejects(
    runGmailAttachmentSaveTool(context, { attachmentId: 'att-reminted', messageId: 'message-1' }, {
      credentialFor: async () => credential as never,
      getGmailAttachment: async () => Buffer.from('twelve bytes'),
      getGmailMessage: async () => receiptMessage([{
        attachmentId: 'att-listed', filename: 'receipt.pdf', mimeType: 'application/pdf', sizeBytes: 999,
      }]),
    }),
    /That attachment id is not a file this message lists/,
  )
})

test('two different files of the same size are not guessed between', async () => {
  const { context } = makeContext()

  await assert.rejects(
    runGmailAttachmentSaveTool(context, { attachmentId: 'att-reminted', messageId: 'message-1' }, {
      credentialFor: async () => credential as never,
      getGmailAttachment: async () => Buffer.from('twelve bytes'),
      getGmailMessage: async () => receiptMessage([
        { attachmentId: 'att-a', filename: 'receipt.pdf', mimeType: 'application/pdf', sizeBytes: 12 },
        { attachmentId: 'att-b', filename: 'invoice.pdf', mimeType: 'application/pdf', sizeBytes: 12 },
      ]),
    }),
    /This message lists 2 different files of exactly that size, so which one this is cannot be told/,
  )
})

test('saving needs a person whose mailbox it is', async () => {
  const { context } = makeContext({}, null)
  let called = false

  await assert.rejects(
    runGmailAttachmentSaveTool(context, { attachmentId: 'att-1', messageId: 'message-1' }, {
      credentialFor: async () => {
        called = true
        return credential as never
      },
    }),
    /only reach your Google account when a person asks/i,
  )
  assert.equal(called, false)
})
