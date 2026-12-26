import assert from 'node:assert/strict'
import test from 'node:test'

import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import type { FileService } from '@nessie/runtime'

import { ACCOUNT, ORGANIZATION, TEAM, USER, makeBridgeContext } from './mail-bridge.fixture.js'
import { CONFIRM_SHARED_FINANCE_ERROR, runMailSendToFinanceTool } from './mail-bridge-tools.js'

type Business = { id: string; bookKey: string; isDefault: boolean }
type Unique = { organizationId_teamId_entityKey: { entityKey: string } }

const pdf = Buffer.from('%PDF-1.7 invoice receipt content')
const request = {
  source: 'gmail' as const, accountId: ACCOUNT, threadId: 'thread-abc', messageId: 'msg-1', attachmentIndex: 0,
  amount: '125.00', note: 'Hotel invoice', confirmSharedFinance: true,
}

/** One Gmail message with a PDF, a person allowed to save receipts, and the team's Finance businesses. */
function financeMail(businesses: Business[] = [], duplicateIn?: string) {
  const receipts: Array<{ bookId: string }> = []
  const books: Array<{ entityKey: string; entityId: string | null }> = []
  const connection = {
    id: ACCOUNT, provider: 'google', status: 'active', label: 'Personal Gmail', externalUserId: 'alex@gmail.com',
    organizationId: ORGANIZATION, ownerUserId: USER, teamId: TEAM, disabledCapabilities: [],
    grantedScopes: ['https://www.googleapis.com/auth/gmail.readonly'],
  }
  const context = makeBridgeContext({
    $queryRaw: async (query: { values: unknown[] }) =>
      query.values.includes('finance_cash') && query.values.includes('create') ? [{
        scope: 'team', scopeId: TEAM, resourceType: 'finance_cash', action: 'create', effect: 'allow',
        actorType: 'user', actorId: USER, priority: 0, conditions: null,
      }] : [],
    financeEntity: {
      findFirst: async ({ where }: { where: { isDefault?: boolean } }) =>
        businesses.find(row => where.isDefault === undefined || row.isDefault === where.isDefault) ?? null,
      count: async () => businesses.length,
    },
    financeCashBook: {
      upsert: async ({ where, create }: { where: Unique; create: { entityKey: string; entityId: string | null } }) => {
        assert.equal(where.organizationId_teamId_entityKey.entityKey, create.entityKey)
        books.push({ entityKey: create.entityKey, entityId: create.entityId })
        return { id: 'book-' + create.entityKey, currency: 'USD' }
      },
    },
    financeCashReceipt: {
      findFirst: async ({ where }: { where: { bookId: string } }) =>
        where.bookId === duplicateIn ? { id: 'receipt-0', label: 'Same invoice' } : null,
      create: async ({ data }: { data: { bookId: string } }) => {
        receipts.push(data)
        return { id: 'receipt-1', label: 'Hotel invoice' }
      },
    },
    commsConnection: {
      findFirst: async () => ({ id: ACCOUNT }),
      findMany: async ({ where }: { where: Record<string, unknown> }) => where.provider === 'google' ? [connection] : [],
      findUnique: async () => ({
        ...connection,
        credential: {
          accessTokenCiphertext: sealSecret(
            { activeVersion: 'v1', keys: { v1: 'bridge-test-secret' } }, 'gmail-token',
            AT_REST_SECRET_PURPOSE.commsCredential,
          ),
          refreshTokenCiphertext: null, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date(),
        },
      }),
      updateMany: async () => ({ count: 1 }),
    },
  })
  const fetchPdf = async (url: string) => {
    const body = String(url).includes('/messages/msg-1/attachments/')
      ? { data: pdf.toString('base64url') }
      : {
        id: 'msg-1', threadId: 'thread-abc', internalDate: String(Date.now()), labelIds: ['INBOX'],
        payload: {
          headers: [{ name: 'Subject', value: 'Hotel' }, { name: 'From', value: 'billing@hotel.example' }],
          parts: [{ partId: '1', filename: 'hotel.pdf', mimeType: 'application/pdf',
            body: { attachmentId: 'att-pdf-1', size: pdf.byteLength } }],
        },
      }
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
  }
  const files = {
    store: async () => ({
      attachment: { id: 'att-file-1', filename: 'hotel.pdf', mime: 'application/pdf', sizeBytes: BigInt(pdf.byteLength) },
      bytesWritten: pdf.byteLength, contentDigest: 'abc123',
    }),
  } as unknown as FileService
  return { context, books, receipts, deps: { fetch: fetchPdf as never, files } }
}

const savedPath = (result: { outputPreview: string }) =>
  (JSON.parse(result.outputPreview) as { path: string }).path

test('mail_send_to_finance asks before copying a personal attachment into shared Finance', async () => {
  const { context, receipts, deps } = financeMail()
  await assert.rejects(
    runMailSendToFinanceTool(context, { ...request, confirmSharedFinance: undefined }, deps),
    new RegExp(CONFIRM_SHARED_FINANCE_ERROR),
  )
  assert.equal(receipts.length, 0)
})

test('mail_send_to_finance saves to the only books of a team without businesses', async () => {
  const { context, books, receipts, deps } = financeMail()
  const saved = await runMailSendToFinanceTool(context, request, deps)
  assert.equal(saved.toolName, 'mail_send_to_finance')
  assert.deepEqual(books, [{ entityKey: 'default', entityId: null }])
  assert.equal(receipts.length, 1)
  assert.equal(savedPath(saved), '/finance/live/cash/receipts/receipt-1')
})

test('mail_send_to_finance saves to the default business, not to the one that owns the first books', async () => {
  const first = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', bookKey: 'default', isDefault: false }
  const second = { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    bookKey: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', isDefault: true }
  const { context, books, receipts, deps } = financeMail([first, second])
  const saved = await runMailSendToFinanceTool(context, request, deps)
  assert.deepEqual(books, [{ entityKey: second.bookKey, entityId: second.id }])
  assert.deepEqual(receipts.map(row => row.bookId), ['book-' + second.bookKey])
  assert.equal(savedPath(saved), `/finance/live/cash/receipts/receipt-1?entityId=${second.id}`)

  const again = financeMail([first, second], 'book-' + second.bookKey)
  await assert.rejects(runMailSendToFinanceTool(again.context, request, again.deps),
    new RegExp(`/finance/live/cash/receipts/receipt-0\\?entityId=${second.id}`))
  assert.equal(again.receipts.length, 0)
})
