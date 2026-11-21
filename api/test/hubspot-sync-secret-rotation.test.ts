import assert from 'node:assert/strict'
import test from 'node:test'
import { AT_REST_SECRET_PURPOSE, decryptWithKeyRing, encryptWithKeyRing } from '@nessie/runtime'
import { rotateDurableAtRestSecrets } from '../src/services/at-rest-secret-rotation.js'

test('both existing bearer and personal sync references retain their credential through at-rest rotation', async () => {
  const old = { activeVersion: 'old', keys: { old: 'prior-fixture-root', current: 'active-fixture-root' } }
  const current = { ...old, activeVersion: 'current' }
  const value = JSON.stringify({ accessToken: 'raw-fixture-credential' })
  const rows = ['secret_hubspot_sync_fixture', 'secret_hubspot_sync_personal_fixture'].map((ref) => ({
    ref, ...encryptWithKeyRing(old, AT_REST_SECRET_PURPOSE.mcpOauth, value),
  }))
  const empty = { findMany: async () => [] }
  const prisma = {
    boardSource: empty, boardSourceAuthorityEpoch: empty, boardSourceConnectionCredential: empty, cloudBrowser: empty,
    commsConnectionCredential: empty, commsCustomerImportBatch: empty, commsMetaConnectSession: empty,
    commsMetaPageCredential: empty, executorCommand: empty, mailboxConnectionCredential: empty,
    productWebhookSecret: empty, uoaAssuranceCredential: empty, uoaSessionCredential: empty, kelpieJob: empty,
    teamDatabase: empty, runCheckpoint: empty, runWorkerContext: empty,
    $executeRaw: async () => 0,
    $transaction: async <T>(work: (tx: unknown) => Promise<T>) => work(prisma),
    mcpOAuthSecret: {
      findMany: async (args: { where?: { ref?: { gt: string } } }) =>
        rows.filter((row) => row.ref > (args.where?.ref?.gt ?? '')),
      findUnique: async (args: { where: { ref: string } }) => rows.find((row) => row.ref === args.where.ref),
      updateMany: async (args: { where: typeof rows[number]; data: Omit<typeof rows[number], 'ref'> }) => {
        const row = rows.find((item) => item.ref === args.where.ref)!
        assert.equal(row.ciphertext, args.where.ciphertext)
        Object.assign(row, args.data)
        return { count: 1 }
      },
    },
  }
  const result = await rotateDurableAtRestSecrets(prisma as never, current)
  assert.deepEqual(result.mcp_oauth_secret, { rotated: 2, conflicts: 0 })
  for (const row of rows) {
    const opened = decryptWithKeyRing(current, AT_REST_SECRET_PURPOSE.mcpOauth, row)
    assert.equal(opened.keyVersion, 'current')
    assert.equal(opened.plaintext, value)
  }
})
