import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AT_REST_SECRET_PURPOSE,
  decryptWithKeyRing,
  deriveSecretKey,
  encryptWithKey,
  encryptWithKeyRing,
  openSecret,
  sealSecret,
} from '@nessie/runtime'
import { createPgSecretResolver } from '@nessie/mcp-manage'

import {
  AtRestSecretRotationError,
  rotateDurableAtRestSecrets,
} from '../src/services/at-rest-secret-rotation.js'
import { sealImportStaging } from '../src/services/comms/customer-import/staging.js'

const legacyRoot = 'legacy-root-for-rotation-tests'
const activeRoot = 'active-root-for-rotation-tests'
const ring = {
  activeVersion: '2026-09',
  keys: { '2026-09': activeRoot },
  legacyKey: legacyRoot,
} as const

const emptyFindMany = async () => []

const basePrisma = (
  uoaSessionCredential: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
) => ({
  boardSource: { findMany: emptyFindMany },
  boardSourceAuthorityEpoch: { findMany: emptyFindMany },
  boardSourceConnectionCredential: { findMany: emptyFindMany },
  cloudBrowser: { findMany: emptyFindMany },
  commsConnectionCredential: { findMany: emptyFindMany },
  commsCustomerImportBatch: { findMany: emptyFindMany },
  commsMetaConnectSession: { findMany: emptyFindMany },
  commsMetaPageCredential: { findMany: emptyFindMany },
  executorCommand: { findMany: emptyFindMany },
  kelpieJob: { findMany: emptyFindMany },
  mailboxConnectionCredential: { findMany: emptyFindMany },
  mcpOAuthSecret: { findMany: emptyFindMany },
  productWebhookSecret: { findMany: emptyFindMany },
  uoaAssuranceCredential: { findMany: emptyFindMany },
  uoaSessionCredential,
  ...overrides,
})

const legacyUoaRow = () => {
  const encrypted = encryptWithKey(deriveSecretKey(legacyRoot), 'refresh-token')
  return { familyId: 'family-a', ...{
    refreshTokenAuthTag: encrypted.authTag,
    refreshTokenCiphertext: encrypted.ciphertext,
    refreshTokenIv: encrypted.iv,
  } }
}

test('rotates batch-bound import staging and cannot restore a concurrently cancelled batch', async () => {
  const rotationRing = { ...ring, keys: { '2026-06': 'prior-import-root', ...ring.keys } }
  const stage = { workbook: [], selection: null, properties: [], mappings: [], schemaHash: null,
    suggestion: { state: 'idle' as const, code: null, message: null }, validation: null, propertyAttempts: [],
    remote: null, included: null }
  const rows = ['batch-a', 'batch-b'].map((id) => ({ id,
    stagingCiphertext: sealImportStaging({ ...rotationRing, activeVersion: '2026-06' }, id, stage) as string | null }))
  const original = rows.map((row) => ({ ...row }))
  const prisma = basePrisma({ findMany: emptyFindMany }, {
    commsCustomerImportBatch: {
      findMany: async (args: {
        where: { id?: { gt: string }; stagingCiphertext: { not: null } }; take: number
      }) => {
        assert.deepEqual(args.where.stagingCiphertext, { not: null })
        return rows.filter((row) => row.stagingCiphertext && row.id > (args.where.id?.gt ?? ''))
          .slice(0, args.take).map((row) => ({ ...row }))
      },
      updateMany: async (args: {
        where: { id: string; stagingCiphertext: string }; data: { stagingCiphertext: string }
      }) => {
        const row = rows.find((row) => row.id === args.where.id)!
        assert.equal(args.where.stagingCiphertext, original.find((item) => item.id === row.id)!.stagingCiphertext)
        assert.deepEqual(Object.keys(args.data), ['stagingCiphertext'])
        if (row.id === 'batch-b') row.stagingCiphertext = null // Cancellation wins after the page was read.
        if (row.stagingCiphertext !== args.where.stagingCiphertext) return { count: 0 }
        row.stagingCiphertext = args.data.stagingCiphertext
        return { count: 1 }
      },
    },
  })
  const result = await rotateDurableAtRestSecrets(prisma as never, rotationRing, { batchSize: 1 })
  assert.deepEqual(result.comms_customer_import_batches, { conflicts: 1, rotated: 1 })
  assert.equal(openSecret(ring, rows[0]!.stagingCiphertext!, 'comms.customer-import.batch-a'), JSON.stringify(stage))
  assert.throws(() => openSecret(ring, rows[0]!.stagingCiphertext!, 'comms.customer-import.batch-b'))
  assert.equal(rows[1]!.stagingCiphertext, null)
})

test('refuses import staging sealed for a different batch before a replacement write', async () => {
  let writes = 0
  const prisma = basePrisma({ findMany: emptyFindMany }, { commsCustomerImportBatch: {
    findMany: async () => [{ id: 'batch-a',
      stagingCiphertext: sealSecret(ring, 'private-source', 'comms.customer-import.batch-b') }],
    updateMany: async () => { writes++; return { count: 1 } },
  } })
  await assert.rejects(rotateDurableAtRestSecrets(prisma as never, ring),
    (error: unknown) => error instanceof AtRestSecretRotationError
      && error.message.includes('comms_customer_import_batches'))
  assert.equal(writes, 0)
})

test('re-encrypts legacy UOA refresh credentials under the active version', async () => {
  const row = legacyUoaRow()
  let replacement: Record<string, string> | undefined
  const prisma = basePrisma({
    findMany: async (args: { where?: { familyId?: { gt: string } } }) =>
      args.where?.familyId ? [] : [row],
    updateMany: async (args: { data: Record<string, string> }) => {
      replacement = args.data
      return { count: 1 }
    },
  })

  const result = await rotateDurableAtRestSecrets(prisma as never, ring)

  assert.deepEqual(result.uoa_session_credentials, { conflicts: 0, rotated: 1 })
  assert.ok(replacement)
  const opened = decryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.uoaRefresh, {
    authTag: replacement.refreshTokenAuthTag,
    ciphertext: replacement.refreshTokenCiphertext,
    iv: replacement.refreshTokenIv,
  })
  assert.equal(opened.plaintext, 'refresh-token')
  assert.equal(opened.keyVersion, ring.activeVersion)
})

test('re-encrypts a retained prior-version envelope under the active version', async () => {
  const rotationRing = {
    ...ring,
    keys: { '2026-06': 'prior-root-for-rotation-tests', ...ring.keys },
  }
  const priorWriteRing = {
    activeVersion: '2026-06',
    keys: rotationRing.keys,
    legacyKey: legacyRoot,
  }
  const prior = encryptWithKeyRing(
    priorWriteRing,
    AT_REST_SECRET_PURPOSE.uoaRefresh,
    'refresh-token',
  )
  const row = {
    familyId: 'family-old-version',
    refreshTokenAuthTag: prior.authTag,
    refreshTokenCiphertext: prior.ciphertext,
    refreshTokenIv: prior.iv,
  }
  let replacement: Record<string, string> | undefined
  const prisma = basePrisma({
    findMany: async (args: { where?: { familyId?: { gt: string } } }) =>
      args.where?.familyId ? [] : [row],
    updateMany: async (args: { data: Record<string, string> }) => {
      replacement = args.data
      return { count: 1 }
    },
  })

  await rotateDurableAtRestSecrets(prisma as never, rotationRing)

  assert.ok(replacement)
  assert.equal(
    decryptWithKeyRing(rotationRing, AT_REST_SECRET_PURPOSE.uoaRefresh, {
      authTag: replacement.refreshTokenAuthTag,
      ciphertext: replacement.refreshTokenCiphertext,
      iv: replacement.refreshTokenIv,
    }).keyVersion,
    rotationRing.activeVersion,
  )
})

test('reports a CAS conflict and continues safely when a concurrent writer wins', async () => {
  const row = legacyUoaRow()
  const prisma = basePrisma({
    findMany: async (args: { where?: { familyId?: { gt: string } } }) =>
      args.where?.familyId ? [] : [row],
    updateMany: async () => ({ count: 0 }),
  })

  const result = await rotateDurableAtRestSecrets(prisma as never, ring)

  assert.deepEqual(result.uoa_session_credentials, { conflicts: 1, rotated: 0 })
})

test('rerunning after a conflict converges once the competing write is finished', async () => {
  const row = legacyUoaRow()
  let competingWrite = true
  const prisma = basePrisma({
    findMany: async (args: { where?: { familyId?: { gt: string } } }) =>
      args.where?.familyId ? [] : [row],
    updateMany: async () => {
      if (competingWrite) {
        competingWrite = false
        return { count: 0 }
      }
      return { count: 1 }
    },
  })

  const first = await rotateDurableAtRestSecrets(prisma as never, ring)
  const second = await rotateDurableAtRestSecrets(prisma as never, ring)

  assert.equal(first.uoa_session_credentials.conflicts, 1)
  assert.deepEqual(second.uoa_session_credentials, { conflicts: 0, rotated: 1 })
})

test('uses a monotonic keyset after a concurrent delete instead of a cursor', async () => {
  const row = legacyUoaRow()
  let deleted = false
  const prisma = basePrisma({
    findMany: async (args: { cursor?: unknown; where?: { familyId?: { gt: string } } }) => {
      assert.equal(args.cursor, undefined)
      if (args.where?.familyId?.gt === row.familyId) return []
      return deleted ? [] : [row]
    },
    updateMany: async () => {
      deleted = true
      return { count: 1 }
    },
  })

  const result = await rotateDurableAtRestSecrets(prisma as never, ring, { batchSize: 1 })

  assert.deepEqual(result.uoa_session_credentials, { conflicts: 0, rotated: 1 })
})

test('writes the active string version to every credential progress mirror', async () => {
  const packed = (plaintext: string) => {
    const encrypted = encryptWithKey(deriveSecretKey(legacyRoot), plaintext)
    return `${encrypted.iv}.${encrypted.authTag}.${encrypted.ciphertext}`
  }
  const board = { accessTokenCiphertext: packed('board-token'), id: 'board-a', refreshTokenCiphertext: null }
  const comms = { accessTokenCiphertext: packed('comms-token'), id: 'comms-a', refreshTokenCiphertext: null }
  const mailbox = { id: 'mailbox-a', secretCiphertext: packed('mailbox-password') }
  const metaPage = { id: 'meta-page-a', pageTokenCiphertext: packed('page-token') }
  const metaSession = { discoveryCiphertext: packed('{"pages":[]}'), id: 'meta-session-a' }
  const written: Array<Record<string, unknown>> = []
  const page = <T extends { id: string }>(row: T) =>
    async (args: { where?: { id?: { gt: string } } }) => args.where?.id ? [] : [row]
  const prisma = basePrisma({ findMany: emptyFindMany }, {
    boardSourceConnectionCredential: {
      findMany: page(board),
      updateMany: async (args: { data: Record<string, unknown> }) => {
        written.push(args.data)
        return { count: 1 }
      },
    },
    commsConnectionCredential: {
      findMany: page(comms),
      updateMany: async (args: { data: Record<string, unknown> }) => {
        written.push(args.data)
        return { count: 1 }
      },
    },
    mailboxConnectionCredential: {
      findMany: page(mailbox),
      updateMany: async (args: { data: Record<string, unknown> }) => {
        written.push(args.data)
        return { count: 1 }
      },
    },
    commsMetaPageCredential: {
      findMany: page(metaPage),
      updateMany: async (args: { data: Record<string, unknown> }) => {
        written.push(args.data)
        return { count: 1 }
      },
    },
    commsMetaConnectSession: {
      findMany: page(metaSession),
      updateMany: async (args: { data: Record<string, unknown> }) => {
        written.push(args.data)
        return { count: 1 }
      },
    },
  })

  const result = await rotateDurableAtRestSecrets(prisma as never, ring)

  assert.deepEqual(
    written.map((data) => data.keyVersion),
    Array.from({ length: 5 }, () => ring.activeVersion),
  )
  assert.equal(result.board_source_connection_credentials.rotated, 1)
  assert.equal(result.comms_connection_credentials.rotated, 1)
  assert.equal(result.mailbox_connection_credentials.rotated, 1)
  assert.equal(result.comms_meta_page_credentials.rotated, 1)
  assert.equal(result.comms_meta_connect_sessions.rotated, 1)
})

test('re-seals Meta Page tokens and connect discoveries under their own purposes', async () => {
  const rotationRing = {
    ...ring,
    keys: { '2026-06': 'prior-root-for-meta-rotation', ...ring.keys },
  }
  const priorWriteRing = { ...rotationRing, activeVersion: '2026-06' }
  const pageToken = sealSecret(priorWriteRing, 'page-token-101', AT_REST_SECRET_PURPOSE.commsMetaCredential)
  const discovery = sealSecret(
    priorWriteRing, '{"pages":[{"pageId":"101"}]}', AT_REST_SECRET_PURPOSE.commsMetaDiscovery,
  )
  const writes: Record<string, Record<string, unknown>> = {}
  const where: Record<string, Record<string, unknown>> = {}
  const page = <T extends { id: string }>(row: T) =>
    async (args: { where?: { id?: { gt: string } } }) => args.where?.id ? [] : [row]
  const capture = (store: string) => async (args: {
    data: Record<string, unknown>
    where: Record<string, unknown>
  }) => {
    writes[store] = args.data
    where[store] = args.where
    return { count: 1 }
  }
  const prisma = basePrisma({ findMany: emptyFindMany }, {
    commsMetaPageCredential: {
      findMany: page({ id: 'credential-a', pageTokenCiphertext: pageToken }),
      updateMany: capture('credential'),
    },
    commsMetaConnectSession: {
      findMany: page({ discoveryCiphertext: discovery, id: 'session-a' }),
      updateMany: capture('session'),
    },
  })

  await rotateDurableAtRestSecrets(prisma as never, rotationRing)

  assert.deepEqual(where.credential, { id: 'credential-a', pageTokenCiphertext: pageToken })
  assert.deepEqual(where.session, { id: 'session-a', discoveryCiphertext: discovery })
  assert.equal(writes.credential?.keyVersion, rotationRing.activeVersion)
  assert.equal(writes.session?.keyVersion, rotationRing.activeVersion)
  assert.equal(openSecret(ring, String(writes.credential?.pageTokenCiphertext),
    AT_REST_SECRET_PURPOSE.commsMetaCredential), 'page-token-101', 'the prior root is no longer needed')
  assert.equal(openSecret(ring, String(writes.session?.discoveryCiphertext),
    AT_REST_SECRET_PURPOSE.commsMetaDiscovery), '{"pages":[{"pageId":"101"}]}')

  const crossed = basePrisma({ findMany: emptyFindMany }, {
    commsMetaPageCredential: {
      findMany: page({ id: 'credential-b', pageTokenCiphertext: discovery }),
      updateMany: capture('crossed'),
    },
  })
  await assert.rejects(
    rotateDurableAtRestSecrets(crossed as never, rotationRing),
    (error: unknown) => error instanceof AtRestSecretRotationError
      && error.message.includes('comms_meta_page_credentials'),
    'a discovery ciphertext is never accepted as a Page credential',
  )
})

test('fails closed when a required root is missing or ciphertext belongs to another purpose', async () => {
  const missingLegacy = legacyUoaRow()
  const missingLegacyPrisma = basePrisma({
    findMany: async (args: { where?: { familyId?: { gt: string } } }) =>
      args.where?.familyId ? [] : [missingLegacy],
    updateMany: async () => ({ count: 1 }),
  })
  await assert.rejects(
    rotateDurableAtRestSecrets(missingLegacyPrisma as never, {
      activeVersion: ring.activeVersion,
      keys: ring.keys,
    }),
    (error: unknown) => error instanceof AtRestSecretRotationError
      && error.message.includes('uoa_session_credentials'),
  )

  const wrongPurpose = encryptWithKeyRing(
    ring,
    AT_REST_SECRET_PURPOSE.pushCredential,
    'refresh-token',
  )
  const wrongPurposePrisma = basePrisma({
    findMany: async (args: { where?: { familyId?: { gt: string } } }) => args.where?.familyId
      ? []
      : [{
          familyId: 'family-b',
          refreshTokenAuthTag: wrongPurpose.authTag,
          refreshTokenCiphertext: wrongPurpose.ciphertext,
          refreshTokenIv: wrongPurpose.iv,
        }],
    updateMany: async () => ({ count: 1 }),
  })
  await assert.rejects(
    rotateDurableAtRestSecrets(wrongPurposePrisma as never, ring),
    (error: unknown) => error instanceof AtRestSecretRotationError
      && error.message.includes('uoa_session_credentials'),
  )

  const oldEnvelope = encryptWithKeyRing(
    {
      activeVersion: '2026-06',
      keys: { '2026-06': 'retired-root-for-fail-closed-test' },
    },
    AT_REST_SECRET_PURPOSE.uoaRefresh,
    'refresh-token',
  )
  const missingVersionPrisma = basePrisma({
    findMany: async (args: { where?: { familyId?: { gt: string } } }) => args.where?.familyId
      ? []
      : [{
          familyId: 'family-c',
          refreshTokenAuthTag: oldEnvelope.authTag,
          refreshTokenCiphertext: oldEnvelope.ciphertext,
          refreshTokenIv: oldEnvelope.iv,
        }],
    updateMany: async () => ({ count: 1 }),
  })
  await assert.rejects(
    rotateDurableAtRestSecrets(missingVersionPrisma as never, ring),
    (error: unknown) => error instanceof AtRestSecretRotationError
      && error.message.includes('uoa_session_credentials'),
  )
})

test('serializes an expired prior-version MCP refresh with maintenance rotation and a rerun', async () => {
  const rotationRing = {
    ...ring,
    keys: { '2026-06': 'prior-root-for-mcp-refresh-race', ...ring.keys },
  }
  const priorWriteRing = { ...rotationRing, activeVersion: '2026-06' }
  const ref = 'secret_oauth_refresh-race'
  const initial = encryptWithKeyRing(
    priorWriteRing,
    AT_REST_SECRET_PURPOSE.mcpOauth,
    JSON.stringify({
      accessToken: 'stale-token',
      clientId: 'client-1',
      expiresAt: 0,
      refreshToken: 'refresh-1',
      tokenEndpoint: 'https://93.184.216.35/token',
    }),
  )
  let row = { ref, ...initial }
  let transactionTail = Promise.resolve()
  const refreshStarted = Promise.withResolvers<void>()
  const allowRefresh = Promise.withResolvers<void>()
  const prisma = basePrisma({ findMany: emptyFindMany }, {
    $executeRaw: async () => 0,
    $transaction: async <T>(work: (tx: unknown) => Promise<T>) => {
      const previous = transactionTail
      const release = Promise.withResolvers<void>()
      transactionTail = release.promise
      await previous
      try {
        return await work(prisma)
      } finally {
        release.resolve()
      }
    },
    mcpOAuthSecret: {
      findMany: async (args: { where?: { ref?: { gt: string } } }) =>
        args.where?.ref ? [] : [row],
      findUnique: async () => row,
      updateMany: async (args: {
        data: Omit<typeof row, 'ref'>
        where: typeof row
      }) => {
        if (
          args.where.authTag !== row.authTag
          || args.where.ciphertext !== row.ciphertext
          || args.where.iv !== row.iv
        ) return { count: 0 }
        row = { ref, ...args.data }
        return { count: 1 }
      },
    },
  })
  const resolver = createPgSecretResolver(prisma as never, rotationRing, {
    fetchImpl: (async () => {
      refreshStarted.resolve()
      await allowRefresh.promise
      return new Response(JSON.stringify({
        access_token: 'fresh-token', expires_in: 3600, refresh_token: 'refresh-2',
      }), { headers: { 'content-type': 'application/json' }, status: 200 })
    }) as typeof fetch,
  })

  const refresh = resolver.resolve(ref)
  await refreshStarted.promise
  const maintenance = rotateDurableAtRestSecrets(prisma as never, rotationRing)
  allowRefresh.resolve()

  assert.equal(await refresh, 'fresh-token')
  const first = await maintenance
  assert.deepEqual(first.mcp_oauth_secret, { conflicts: 0, rotated: 1 })
  const opened = decryptWithKeyRing(rotationRing, AT_REST_SECRET_PURPOSE.mcpOauth, row)
  const bundle = JSON.parse(opened.plaintext) as { accessToken: string; refreshToken: string }
  assert.equal(opened.keyVersion, rotationRing.activeVersion)
  assert.equal(bundle.accessToken, 'fresh-token')
  assert.equal(bundle.refreshToken, 'refresh-2')

  const rerun = await rotateDurableAtRestSecrets(prisma as never, rotationRing)
  assert.deepEqual(rerun.mcp_oauth_secret, { conflicts: 0, rotated: 1 })
  const afterRerun = decryptWithKeyRing(rotationRing, AT_REST_SECRET_PURPOSE.mcpOauth, row)
  assert.equal((JSON.parse(afterRerun.plaintext) as { refreshToken: string }).refreshToken, 'refresh-2')
})


test('rotates every historical board epoch using purpose-bound envelopes and ciphertext CAS', async () => {
  const priorRing = { activeVersion: '2026-06', keys: { '2026-06': legacyRoot } }
  const rotationRing = { ...ring, keys: { ...priorRing.keys, ...ring.keys } }
  const access = sealSecret(priorRing, 'epoch-access', AT_REST_SECRET_PURPOSE.boardSourceCredential)
  const refresh = sealSecret(priorRing, 'epoch-refresh', AT_REST_SECRET_PURPOSE.boardSourceCredential)
  let replacement: { accessTokenCiphertext: string; refreshTokenCiphertext: string; keyVersion: string } | undefined
  const prisma = basePrisma({ findMany: emptyFindMany }, { boardSourceAuthorityEpoch: {
    findMany: async (args: { where?: unknown }) => args.where ? []
      : [{ id: 'epoch-a', accessTokenCiphertext: access, refreshTokenCiphertext: refresh }],
    updateMany: async (args: { where: Record<string, string>; data: NonNullable<typeof replacement> }) => {
      assert.equal(args.where.accessTokenCiphertext, access)
      assert.equal(args.where.refreshTokenCiphertext, refresh)
      replacement = args.data
      return { count: 1 }
    },
  } })
  const result = await rotateDurableAtRestSecrets(prisma as never, rotationRing)
  assert.deepEqual(result.board_source_authority_epochs, { conflicts: 0, rotated: 1 })
  assert.ok(replacement)
  assert.equal(replacement.keyVersion, ring.activeVersion)
  assert.equal(openSecret(ring, replacement.accessTokenCiphertext,
    AT_REST_SECRET_PURPOSE.boardSourceCredential), 'epoch-access')
  assert.equal(openSecret(ring, replacement.refreshTokenCiphertext,
    AT_REST_SECRET_PURPOSE.boardSourceCredential), 'epoch-refresh')
})
