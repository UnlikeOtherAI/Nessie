import crypto from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import {
  DEEPSIGNAL_MCP_CREDENTIAL_REF,
  AT_REST_SECRET_PURPOSE,
  decryptWithKeyRing,
  encryptWithKeyRing,
  toEncryptionKeyRing,
  verifyHmacSignature,
  type EncryptionKeyRingInput,
} from '@nessie/runtime'

/**
 * Per-organization inbound-webhook signing secret store (DeepSignal §6).
 *
 * A product (DeepSignal) returns a signing secret exactly once when a webhook is
 * registered on its side; a Nessie org admin pastes it here. It is stored
 * encrypted at rest (AES-256-GCM under a versioned, purpose-bound deployment
 * key ring) and only ever read to verify an inbound HMAC. `resolveSignedWebhookOrg`
 * identifies which org a signed request belongs to by finding the stored secret
 * that reproduces the request signature — so a single unauthenticated receiver
 * URL serves every org without leaking which org a request targeted.
 */

export class ProductWebhookSecretError extends Error {
  readonly code = 'PRODUCT_WEBHOOK_SECRET_REUSES_APP_CREDENTIAL'

  constructor() {
    super('A webhook signing secret must be distinct from every application credential.')
    this.name = 'ProductWebhookSecretError'
  }
}

const sameSecret = (left: string, right: string): boolean => {
  const leftDigest = crypto.createHash('sha256').update(left).digest()
  const rightDigest = crypto.createHash('sha256').update(right).digest()
  return crypto.timingSafeEqual(leftDigest, rightDigest)
}

const assertWebhookSecretIsIndependent = (
  input: { productSlug: string; secret: string },
  env: NodeJS.ProcessEnv = process.env,
): void => {
  if (input.productSlug !== 'deepsignal') return
  const reservedNames = [
    DEEPSIGNAL_MCP_CREDENTIAL_REF,
    'LEDGER_PROXY_TOKEN',
    'NESSIE_MODEL_API_KEY',
    'UOA_CLIENT_SECRET',
    'NESSIE_AUTH_SECRET',
  ]
  const reused = reservedNames.some((name) => {
    const value = env[name]?.trim()
    return Boolean(value && sameSecret(value, input.secret))
  })
  if (reused) throw new ProductWebhookSecretError()
}

export const setProductWebhookSecret = async (
  prisma: PrismaClient,
  encryption: EncryptionKeyRingInput,
  input: { organizationId: string; productSlug: string; secret: string },
): Promise<void> => {
  assertWebhookSecretIsIndependent(input)
  const keyRing = toEncryptionKeyRing(encryption)
  const { ciphertext, iv, authTag } = encryptWithKeyRing(
    keyRing,
    AT_REST_SECRET_PURPOSE.productWebhook,
    input.secret,
  )
  const payload = { id: crypto.randomUUID(), ciphertext, iv, authTag }
  await prisma.operationReceipt.upsert({
    where: {
      scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.PRODUCT_WEBHOOK_SECRET,
        scopeId: input.productSlug,
        operationKey: input.organizationId,
      },
    },
    create: {
      scopeKind: OPERATION_RECEIPT_SCOPE.PRODUCT_WEBHOOK_SECRET,
      scopeId: input.productSlug,
      operationKey: input.organizationId,
      organizationId: input.organizationId,
      payload,
    },
    update: { payload },
  })
}

/**
 * Resolve which organization a signed webhook request belongs to by finding the
 * stored secret for `productSlug` whose HMAC-SHA256 over the raw body reproduces
 * the supplied signature. Constant work per candidate row + timing-safe compare.
 * Returns the organization id, or null when no stored secret matches (reject).
 */
export const resolveSignedWebhookOrg = async (
  prisma: PrismaClient,
  encryption: EncryptionKeyRingInput,
  input: { productSlug: string; rawBody: Buffer; signatureHeader: string | undefined },
): Promise<string | null> => {
  if (!input.signatureHeader || input.signatureHeader.trim().length === 0) {
    return null
  }

  const rows = await prisma.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.PRODUCT_WEBHOOK_SECRET,
      scopeId: input.productSlug,
    },
    select: { operationKey: true, organizationId: true, payload: true },
  })
  const keyRing = toEncryptionKeyRing(encryption)

  let matchedOrg: string | null = null
  for (const row of rows) {
    const raw = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : null
    if (!raw || typeof raw.ciphertext !== 'string' || typeof raw.iv !== 'string' || typeof raw.authTag !== 'string') {
      continue
    }
    const orgId = row.organizationId ?? row.operationKey
    let secret: string
    try {
      const opened = decryptWithKeyRing(keyRing, AT_REST_SECRET_PURPOSE.productWebhook, {
        ciphertext: raw.ciphertext,
        iv: raw.iv,
        authTag: raw.authTag,
      })
      secret = opened.plaintext
      if (opened.needsReencryption) {
        const replacement = encryptWithKeyRing(
          keyRing,
          AT_REST_SECRET_PURPOSE.productWebhook,
          secret,
        )
        const nextPayload = {
          ...(typeof raw.id === 'string' ? { id: raw.id } : { id: crypto.randomUUID() }),
          ...replacement,
        }
        await prisma.operationReceipt
          .updateMany({
            where: {
              scopeKind: OPERATION_RECEIPT_SCOPE.PRODUCT_WEBHOOK_SECRET,
              scopeId: input.productSlug,
              operationKey: row.operationKey,
              payload: { equals: row.payload as Prisma.InputJsonValue },
            },
            data: { payload: nextPayload },
          })
          .catch(() => undefined)
      }
    } catch {
      continue
    }
    const matches = verifyHmacSignature({
      encoding: 'hex',
      payload: input.rawBody,
      prefix: 'sha256=',
      secret,
      signature: input.signatureHeader,
    })
    if (matches && matchedOrg === null) {
      matchedOrg = orgId
    }
  }
  return matchedOrg
}
