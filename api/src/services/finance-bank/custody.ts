import { openSecret, sealSecret, type EncryptionKeyRingInput } from '@nessie/runtime'
import { z } from 'zod'
import { FinanceBankHostedUrlSchema, FinanceDirectoryBankIdSchema } from '@nessie/schemas/finance-bank-connections'

const credential = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('link'), token: z.string().min(1), url: FinanceBankHostedUrlSchema, bankId: FinanceDirectoryBankIdSchema.optional() }),
  z.object({ kind: z.literal('item'), token: z.string().min(1) }),
])
type Owner = { id: string; bookId: string; environment: string; provider: string }
export const bankCredentialPurpose = (row: Owner) =>
  ['finance.bank', ...(row.provider === 'plaid' ? [] : [row.provider]), row.environment, row.bookId, row.id].join('.')
export const sealBankCredential = (ring: EncryptionKeyRingInput, row: Owner, value: z.infer<typeof credential>) =>
  sealSecret(ring, JSON.stringify(value), bankCredentialPurpose(row))
export const readBankCredential = (ring: EncryptionKeyRingInput, row: Owner & { credential: string | null }) =>
  credential.parse(JSON.parse(openSecret(ring, row.credential ?? '', bankCredentialPurpose(row))))
