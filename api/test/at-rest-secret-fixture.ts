import { deriveSecretKey, encryptWithKey } from '@nessie/runtime'

export const legacyRoot = 'legacy-root-for-rotation-tests'
export const activeRoot = 'active-root-for-rotation-tests'
export const ring = {
  activeVersion: '2026-09',
  keys: { '2026-09': activeRoot },
  legacyKey: legacyRoot,
} as const

export const emptyFindMany = async () => []

export const basePrisma = (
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
  financeBankConnection: { findMany: emptyFindMany },
  financeBankProviderCustomer: { findMany: emptyFindMany },
  kelpieJob: { findMany: emptyFindMany },
  mailboxConnectionCredential: { findMany: emptyFindMany },
  mcpOAuthSecret: { findMany: emptyFindMany },
  productWebhookSecret: { findMany: emptyFindMany },
  runCheckpoint: { findMany: emptyFindMany },
  runWorkerContext: { findMany: emptyFindMany },
  teamDatabase: { findMany: emptyFindMany },
  uoaAssuranceCredential: { findMany: emptyFindMany },
  uoaSessionCredential,
  ...overrides,
})

export const legacyUoaRow = () => {
  const encrypted = encryptWithKey(deriveSecretKey(legacyRoot), 'refresh-token')
  return { familyId: 'family-a', ...{
    refreshTokenAuthTag: encrypted.authTag,
    refreshTokenCiphertext: encrypted.ciphertext,
    refreshTokenIv: encrypted.iv,
  } }
}

