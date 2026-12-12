import { rotateCheckpointSecrets } from './checkpoint-secret-rotation.js'
import { rotateBoardSourceEpochSecrets } from './board-source-secret-rotation.js'
import { rotateTeamDatabaseSecrets } from './team-database-secret-rotation.js'
import { rotateBankCredentials } from './finance-bank/rotation.js'
import { packedReplacement, rotatePages, countsFor,
  type AtRestSecretRotationResult } from './at-rest-secret-rotation-core.js'
export { AtRestSecretRotationError, type AtRestSecretRotationResult } from './at-rest-secret-rotation-core.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { EPHEMERAL_TOKEN_KIND, OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { withMcpOAuthSecretLock } from '@nessie/mcp-manage'
import {
  AT_REST_SECRET_PURPOSE,
  decryptWithKeyRing,
  encryptWithKeyRing,
  toEncryptionKeyRing,
  type EncryptionKeyRingInput,
} from '@nessie/runtime'

/**
 * The durable ciphertext inventory for encryption-root rotation.
 *
 * This procedure is deliberately an API service rather than a SQL rewrite:
 * only the crypto boundary can authenticate a ciphertext's purpose before it
 * is replaced. Every write compares the ciphertext read from Postgres, so a
 * concurrent credential refresh or normal write wins without being reverted.
 */
const envelopeReplacement = (
  encryption: EncryptionKeyRingInput,
  purpose: string,
  parts: { authTag: string; ciphertext: string; iv: string },
) => {
  const keyRing = toEncryptionKeyRing(encryption)
  const opened = decryptWithKeyRing(keyRing, purpose, parts)
  return encryptWithKeyRing(keyRing, purpose, opened.plaintext)
}

const jsonEnvelopeReplacement = (
  encryption: EncryptionKeyRingInput,
  purpose: string,
  ciphertext: string,
): string => {
  let parsed: { authTag: string; ciphertext: string; iv: string }
  try {
    parsed = JSON.parse(ciphertext) as typeof parsed
  } catch (error) {
    throw new Error('encrypted JSON envelope is not JSON', { cause: error })
  }
  return JSON.stringify(envelopeReplacement(
    encryption,
    purpose,
    parsed,
  ))
}

const mcpSecretPurpose = (ref: string): string => {
  if (ref.startsWith('secret_oauth_')) return AT_REST_SECRET_PURPOSE.mcpOauth
  if (ref.startsWith('secret_hubspot_sync_')) return AT_REST_SECRET_PURPOSE.mcpOauth
  if (ref.startsWith('secret_mcp_')) return AT_REST_SECRET_PURPOSE.mcpCredential
  if (ref.startsWith('secret_push_')) return AT_REST_SECRET_PURPOSE.pushCredential
  if (ref.startsWith('secret_browserbase_')) return AT_REST_SECRET_PURPOSE.browserConnection
  if (ref.startsWith('secret_dashboard_')) return AT_REST_SECRET_PURPOSE.dashboardCredential
  throw new Error(`unrecognised durable secret reference '${ref.slice(0, 32)}'`)
}

/**
 * Authenticate and rewrite every durable at-rest ciphertext under the active
 * ring version. It is safe to run from a one-off maintenance process while API
 * and worker replicas keep serving: the conditional writes never overwrite a
 * concurrent rotation, and any corrupt/missing-key row aborts the procedure
 * before an operator can retire a root.
 */
export const rotateDurableAtRestSecrets = async (
  prisma: PrismaClient,
  encryption: EncryptionKeyRingInput,
  options: { batchSize?: number } = {},
): Promise<AtRestSecretRotationResult> => {
  const batchSize = options.batchSize ?? 100
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 1_000) {
    throw new Error('[at-rest-secret-rotation] batchSize must be an integer from 1 to 1000.')
  }
  const keyRing = toEncryptionKeyRing(encryption)
  const result: AtRestSecretRotationResult = {}

  await rotatePages(
    'uoa_assurance_credentials',
    async (after) => (await prisma.uoaAssuranceCredential.findMany({
      ...(after ? { where: { id: { gt: after } } } : {}), orderBy: { id: 'asc' },
      select: { id: true, ciphertext: true, iv: true, authTag: true }, take: batchSize,
    })).map((row) => ({ id: row.id, row })),
    async (row) => {
      const replacement = envelopeReplacement(encryption, AT_REST_SECRET_PURPOSE.uoaAssurance, row)
      const updated = await prisma.uoaAssuranceCredential.updateMany({
        where: { id: row.id, ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag }, data: replacement,
      })
      return updated.count === 1
    }, countsFor(result, 'uoa_assurance_credentials'),
  )

  await rotatePages(
    'uoa_session_credentials',
    async (after) => (await prisma.uoaSessionCredential.findMany({
      ...(after ? { where: { familyId: { gt: after } } } : {}),
      orderBy: { familyId: 'asc' },
      select: {
        familyId: true, refreshTokenAuthTag: true, refreshTokenCiphertext: true, refreshTokenIv: true,
      },
      take: batchSize,
    })).map((row) => ({ id: row.familyId, row })),
    async (row) => {
      const replacement = envelopeReplacement(encryption, AT_REST_SECRET_PURPOSE.uoaRefresh, {
        authTag: row.refreshTokenAuthTag, ciphertext: row.refreshTokenCiphertext, iv: row.refreshTokenIv,
      })
      const update = await prisma.uoaSessionCredential.updateMany({
        where: {
          familyId: row.familyId,
          refreshTokenAuthTag: row.refreshTokenAuthTag,
          refreshTokenCiphertext: row.refreshTokenCiphertext,
          refreshTokenIv: row.refreshTokenIv,
        },
        data: {
          refreshTokenAuthTag: replacement.authTag,
          refreshTokenCiphertext: replacement.ciphertext,
          refreshTokenIv: replacement.iv,
        },
      })
      return update.count === 1
    },
    countsFor(result, 'uoa_session_credentials'),
  )

  await rotatePages(
    'mcp_oauth_secret',
    async (after) => (await prisma.mcpOAuthSecret.findMany({
      ...(after ? { where: { ref: { gt: after } } } : {}),
      orderBy: { ref: 'asc' },
      select: { authTag: true, ciphertext: true, iv: true, ref: true },
      take: batchSize,
    })).map((row) => ({ id: row.ref, row })),
    async (row) => withMcpOAuthSecretLock(prisma, row.ref, async (tx) => {
      // Re-read under the same lock as automatic provider refresh. A page can
      // be stale while waiting, but it must never replace a newly rotated
      // refresh token with the earlier bundle it originally observed.
      const current = await tx.mcpOAuthSecret.findUnique({ where: { ref: row.ref } })
      if (!current) return false
      const replacement = envelopeReplacement(encryption, mcpSecretPurpose(row.ref), current)
      const update = await tx.mcpOAuthSecret.updateMany({
        where: {
          ref: current.ref,
          ciphertext: current.ciphertext,
          iv: current.iv,
          authTag: current.authTag,
        },
        data: replacement,
      })
      return update.count === 1
    }),
    countsFor(result, 'mcp_oauth_secret'),
  )

  type WebhookKey = { scopeId: string; operationKey: string }
  await rotatePages(
    'product_webhook_secrets',
    async (after: WebhookKey | null) => (await prisma.operationReceipt.findMany({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.PRODUCT_WEBHOOK_SECRET,
        ...(after ? {
          OR: [
            { scopeId: { gt: after.scopeId } },
            { scopeId: after.scopeId, operationKey: { gt: after.operationKey } },
          ],
        } : {}),
      },
      orderBy: [{ scopeId: 'asc' }, { operationKey: 'asc' }],
      select: { scopeId: true, operationKey: true, payload: true },
      take: batchSize,
    })).flatMap((row) => {
      const raw = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
        ? (row.payload as Record<string, unknown>)
        : null
      if (!raw || typeof raw.ciphertext !== 'string' || typeof raw.iv !== 'string' || typeof raw.authTag !== 'string') {
        return []
      }
      return [{
        id: { scopeId: row.scopeId, operationKey: row.operationKey },
        row: {
          scopeId: row.scopeId,
          operationKey: row.operationKey,
          rawPayload: row.payload,
          id: typeof raw.id === 'string' ? raw.id : null,
          ciphertext: raw.ciphertext,
          iv: raw.iv,
          authTag: raw.authTag,
        },
      }]
    }),
    async (row) => {
      const replacement = envelopeReplacement(encryption, AT_REST_SECRET_PURPOSE.productWebhook, row)
      const nextPayload = { ...(row.id ? { id: row.id } : {}), ...replacement }
      const update = await prisma.operationReceipt.updateMany({
        where: {
          scopeKind: OPERATION_RECEIPT_SCOPE.PRODUCT_WEBHOOK_SECRET,
          scopeId: row.scopeId,
          operationKey: row.operationKey,
          payload: { equals: row.rawPayload as Prisma.InputJsonValue },
        },
        data: { payload: nextPayload },
      })
      return update.count === 1
    },
    countsFor(result, 'product_webhook_secrets'),
  )

  await rotateBoardSourceEpochSecrets(prisma, encryption, batchSize, result)

  await rotatePages(
    'board_source_connection_credentials',
    async (after) => (await prisma.boardSourceConnection.findMany({
      where: {
        ...(after ? { id: { gt: after } } : {}),
        accessTokenCiphertext: { not: null },
      },
      orderBy: { id: 'asc' },
      select: { accessTokenCiphertext: true, id: true, refreshTokenCiphertext: true },
      take: batchSize,
    })).map((row) => ({ id: row.id, row })),
    async (row) => {
      if (!row.accessTokenCiphertext) return true
      const accessTokenCiphertext = packedReplacement(
        encryption, AT_REST_SECRET_PURPOSE.boardSourceCredential, row.accessTokenCiphertext,
      )
      const refreshTokenCiphertext = row.refreshTokenCiphertext
        ? packedReplacement(encryption, AT_REST_SECRET_PURPOSE.boardSourceCredential, row.refreshTokenCiphertext)
        : null
      const update = await prisma.boardSourceConnection.updateMany({
        where: {
          id: row.id,
          accessTokenCiphertext: row.accessTokenCiphertext,
          refreshTokenCiphertext: row.refreshTokenCiphertext,
        },
        data: {
          accessTokenCiphertext,
          refreshTokenCiphertext,
          credentialKeyVersion: keyRing.activeVersion,
          credentialUpdatedAt: new Date(),
        },
      })
      return update.count === 1
    },
    countsFor(result, 'board_source_connection_credentials'),
  )

  await rotatePages(
    'board_source_webhook_secrets',
    async (after) => (await prisma.boardSource.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, webhookSecretCiphertext: true },
      take: batchSize,
      where: {
        ...(after ? { id: { gt: after } } : {}),
        webhookSecretCiphertext: { not: null },
      },
    })).map((row) => ({ id: row.id, row })),
    async (row) => {
      const current = row.webhookSecretCiphertext
      if (!current) return true
      const webhookSecretCiphertext = packedReplacement(
        encryption, AT_REST_SECRET_PURPOSE.boardSourceWebhook, current,
      )
      const update = await prisma.boardSource.updateMany({
        where: { id: row.id, webhookSecretCiphertext: current },
        data: { webhookSecretCiphertext },
      })
      return update.count === 1
    },
    countsFor(result, 'board_source_webhook_secrets'),
  )

  await rotatePages(
    'comms_connection_credentials',
    async (after) => (await prisma.commsConnection.findMany({
      where: {
        ...(after ? { id: { gt: after } } : {}),
        credentialAccessTokenCiphertext: { not: null },
      },
      orderBy: { id: 'asc' },
      select: {
        credentialAccessTokenCiphertext: true,
        id: true,
        credentialRefreshTokenCiphertext: true,
      },
      take: batchSize,
    })).map((row) => ({ id: row.id, row })),
    async (row) => {
      if (!row.credentialAccessTokenCiphertext) return true
      const credentialAccessTokenCiphertext = packedReplacement(
        encryption, AT_REST_SECRET_PURPOSE.commsCredential, row.credentialAccessTokenCiphertext,
      )
      const credentialRefreshTokenCiphertext = row.credentialRefreshTokenCiphertext
        ? packedReplacement(encryption, AT_REST_SECRET_PURPOSE.commsCredential, row.credentialRefreshTokenCiphertext)
        : null
      const update = await prisma.commsConnection.updateMany({
        where: {
          id: row.id,
          credentialAccessTokenCiphertext: row.credentialAccessTokenCiphertext,
          credentialRefreshTokenCiphertext: row.credentialRefreshTokenCiphertext,
        },
        data: {
          credentialAccessTokenCiphertext,
          credentialRefreshTokenCiphertext,
          credentialKeyVersion: keyRing.activeVersion,
        },
      })
      return update.count === 1
    },
    countsFor(result, 'comms_connection_credentials'),
  )

  await rotatePages(
    'comms_customer_import_batches',
    async (after) => (await prisma.commsCustomerImportBatch.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, stagingCiphertext: true },
      take: batchSize,
      where: {
        ...(after ? { id: { gt: after } } : {}),
        stagingCiphertext: { not: null },
      },
    })).map((row) => ({ id: row.id, row })),
    async (row) => {
      const current = row.stagingCiphertext
      if (!current) return true
      const stagingCiphertext = packedReplacement(encryption, `comms.customer-import.${row.id}`, current)
      const update = await prisma.commsCustomerImportBatch.updateMany({
        where: { id: row.id, stagingCiphertext: current },
        data: { stagingCiphertext },
      })
      return update.count === 1
    },
    countsFor(result, 'comms_customer_import_batches'),
  )

  await rotatePages(
    'mailbox_connection_credentials',
    async (after) => (await prisma.mailboxConnection.findMany({
      where: {
        ...(after ? { id: { gt: after } } : {}),
        credentialSecretCiphertext: { not: null },
      },
      orderBy: { id: 'asc' },
      select: { id: true, credentialSecretCiphertext: true },
      take: batchSize,
    })).map((row) => ({ id: row.id, row })),
    async (row) => {
      if (!row.credentialSecretCiphertext) return true
      const credentialSecretCiphertext = packedReplacement(
        encryption, AT_REST_SECRET_PURPOSE.mailboxCredential, row.credentialSecretCiphertext,
      )
      const update = await prisma.mailboxConnection.updateMany({
        where: { id: row.id, credentialSecretCiphertext: row.credentialSecretCiphertext },
        data: { credentialKeyVersion: keyRing.activeVersion, credentialSecretCiphertext },
      })
      return update.count === 1
    },
    countsFor(result, 'mailbox_connection_credentials'),
  )

  await rotatePages(
    'comms_meta_page_credentials',
    async (after) => (await prisma.commsMetaPageConnection.findMany({
      where: {
        ...(after ? { id: { gt: after } } : {}),
        pageTokenCiphertext: { not: null },
      },
      orderBy: { id: 'asc' },
      select: { id: true, pageTokenCiphertext: true },
      take: batchSize,
    })).map((row) => ({ id: row.id, row })),
    async (row) => {
      if (!row.pageTokenCiphertext) return true
      const pageTokenCiphertext = packedReplacement(
        encryption, AT_REST_SECRET_PURPOSE.commsMetaCredential, row.pageTokenCiphertext,
      )
      const update = await prisma.commsMetaPageConnection.updateMany({
        where: { id: row.id, pageTokenCiphertext: row.pageTokenCiphertext },
        data: {
          credentialKeyVersion: keyRing.activeVersion,
          credentialUpdatedAt: new Date(),
          pageTokenCiphertext,
        },
      })
      return update.count === 1
    },
    countsFor(result, 'comms_meta_page_credentials'),
  )

  await rotatePages(
    'comms_meta_connect_sessions',
    async (after) => (await prisma.ephemeralAuthToken.findMany({
      orderBy: { lookupKey: 'asc' },
      select: { secretCiphertext: true, lookupKey: true },
      take: batchSize,
      where: {
        kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
        ...(after ? { lookupKey: { gt: after } } : {}),
        secretCiphertext: { not: null },
      },
    })).map((row) => ({ id: row.lookupKey, row })),
    async (row) => {
      const current = row.secretCiphertext
      if (!current) return true
      const secretCiphertext = packedReplacement(
        encryption, AT_REST_SECRET_PURPOSE.commsMetaDiscovery, current,
      )
      const update = await prisma.ephemeralAuthToken.updateMany({
        where: {
          kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
          lookupKey: row.lookupKey,
          secretCiphertext: current,
        },
        data: { secretCiphertext, keyVersion: keyRing.activeVersion },
      })
      return update.count === 1
    },
    countsFor(result, 'comms_meta_connect_sessions'),
  )

  await rotatePages(
    'cloud_browsers',
    async (after) => (await prisma.cloudBrowser.findMany({
      orderBy: { id: 'asc' },
      select: { connectCapabilityCiphertext: true, id: true },
      take: batchSize,
      where: {
        ...(after ? { id: { gt: after } } : {}),
        connectCapabilityCiphertext: { not: null },
      },
    })).map((row) => ({ id: row.id, row })),
    async (row) => {
      const current = row.connectCapabilityCiphertext
      if (!current) return true
      const connectCapabilityCiphertext = packedReplacement(
        encryption, AT_REST_SECRET_PURPOSE.browserSessionCapability, current,
      )
      const update = await prisma.cloudBrowser.updateMany({
        where: { id: row.id, connectCapabilityCiphertext: current },
        data: { connectCapabilityCiphertext },
      })
      return update.count === 1
    },
    countsFor(result, 'cloud_browsers'),
  )

  await rotatePages(
    'executor_commands',
    async (after) => (await prisma.executorCommand.findMany({
      orderBy: { id: 'asc' },
      select: { deliveryPayloadCiphertext: true, id: true, resultCiphertext: true },
      take: batchSize,
      where: {
        ...(after ? { id: { gt: after } } : {}),
        OR: [
          { deliveryPayloadCiphertext: { not: null } },
          { resultCiphertext: { not: null } },
        ],
      },
    })).map((row) => ({ id: row.id, row })),
    async (row) => {
      const deliveryPayloadCiphertext = row.deliveryPayloadCiphertext
        ? jsonEnvelopeReplacement(encryption, AT_REST_SECRET_PURPOSE.executorCommand, row.deliveryPayloadCiphertext)
        : null
      const resultCiphertext = row.resultCiphertext
        ? jsonEnvelopeReplacement(encryption, AT_REST_SECRET_PURPOSE.executorCommand, row.resultCiphertext)
        : null
      const update = await prisma.executorCommand.updateMany({
        where: {
          id: row.id,
          deliveryPayloadCiphertext: row.deliveryPayloadCiphertext,
          resultCiphertext: row.resultCiphertext,
        },
        data: { deliveryPayloadCiphertext, resultCiphertext },
      })
      return update.count === 1
    },
    countsFor(result, 'executor_commands'),
  )

  await rotatePages(
    'kelpie_jobs',
    async after => (await prisma.kelpieJob.findMany({ orderBy: { id: 'asc' }, take: batchSize,
      where: after ? { id: { gt: after } } : {},
      select: { id: true, inputCiphertext: true, resultCiphertext: true },
    })).map(row => ({ id: row.id, row })),
    async row => {
      const inputCiphertext = jsonEnvelopeReplacement(encryption, AT_REST_SECRET_PURPOSE.kelpieJob, row.inputCiphertext)
      const resultCiphertext = row.resultCiphertext
        ? jsonEnvelopeReplacement(encryption, AT_REST_SECRET_PURPOSE.kelpieJob, row.resultCiphertext) : null
      const changed = await prisma.kelpieJob.updateMany({
        where: { id: row.id, inputCiphertext: row.inputCiphertext, resultCiphertext: row.resultCiphertext },
        data: { inputCiphertext, resultCiphertext },
      })
      return changed.count === 1
    }, countsFor(result, 'kelpie_jobs'),
  )

  await rotateCheckpointSecrets(prisma, encryption, result, { batchSize })
  await rotateTeamDatabaseSecrets(prisma, encryption, result, { batchSize })
  await rotateBankCredentials(prisma, encryption, result, batchSize)
  return result
}
