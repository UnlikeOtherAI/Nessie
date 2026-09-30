import type { Prisma } from '@prisma/client'

import { requireAdmittedTeamScope, TeamScopeError } from './team-data-scope.js'

type MintClient = Pick<Prisma.TransactionClient, '$queryRawUnsafe'>
export type ModelSubscriptionCredentialMint = Readonly<{
  reservationId: string; credentialId: string; vaultSecretName: string; vaultReference: string
  reservationExpiresAt: Date
}>
export type PublishedModelSubscriptionCredentialMint = Readonly<{
  subscriptionId: string; credentialId: string; credentialEpoch: number
  vaultSecretName: string; vaultReference: string; expiresAt: Date | null
}>
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const refused = (): never => { throw new TeamScopeError('The original subscription mint was refused.') }
const originalHuman = (): void => {
  const scope = requireAdmittedTeamScope()
  if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user') refused()
}
const projection = (value: unknown, fields: readonly string[]): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) refused()
  const row = value as Record<string, unknown>
  if (Object.keys(row).length !== fields.length || fields.some((field) => !(field in row))) refused()
  return row
}
const id = (value: unknown): string => typeof value === 'string' && uuid.test(value) ? value : refused()
const date = (value: unknown): Date => {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value) : refused()
}
const pointer = (row: Record<string, unknown>, subscriptionId: string, credentialId: string) => {
  const name = `model-subscription-${subscriptionId}-${credentialId}`
  if (row.vaultSecretName !== name || row.vaultReference !== `vault://model-subscriptions/${name}`) refused()
  return { vaultSecretName: name, vaultReference: `vault://model-subscriptions/${name}` }
}

/** Short original scoped transaction before external writes; database allocates and journals the address. */
export const reserveModelSubscriptionCredentialMint = async (
  prisma: MintClient, input: Readonly<{ subscriptionId: string; expectedEpoch: number }>,
): Promise<ModelSubscriptionCredentialMint> => {
  originalHuman()
  if (!uuid.test(input.subscriptionId) || !Number.isSafeInteger(input.expectedEpoch)
    || input.expectedEpoch < 0 || input.expectedEpoch > 2_147_483_646) refused()
  const results = await prisma.$queryRawUnsafe<Array<{ result: unknown }>>(
    'SELECT security.reserve_model_subscription_credential_mint($1::jsonb) AS result', JSON.stringify(input),
  )
  if (results.length !== 1) refused()
  const row = projection(results[0]?.result,
    ['reservationId', 'credentialId', 'vaultSecretName', 'vaultReference', 'reservationExpiresAt'])
  const credentialId = id(row.credentialId)
  return Object.freeze({ reservationId: id(row.reservationId), credentialId,
    ...pointer(row, input.subscriptionId, credentialId), reservationExpiresAt: date(row.reservationExpiresAt) })
}

/** Caller keeps product status/health publication in this same original scoped transaction. */
export const publishModelSubscriptionCredentialMint = async (
  tx: MintClient, input: Readonly<{ reservationId: string; expiresAt: Date | null }>,
): Promise<PublishedModelSubscriptionCredentialMint> => {
  originalHuman()
  if (!uuid.test(input.reservationId) || (input.expiresAt !== null
    && (!(input.expiresAt instanceof Date) || !Number.isFinite(input.expiresAt.getTime())))) refused()
  const results = await tx.$queryRawUnsafe<Array<{ result: unknown }>>(
    'SELECT security.publish_model_subscription_credential_mint($1::jsonb) AS result',
    JSON.stringify({ reservationId: input.reservationId, expiresAt: input.expiresAt?.toISOString() ?? null }),
  )
  if (results.length !== 1) refused()
  const row = projection(results[0]?.result,
    ['subscriptionId', 'credentialId', 'credentialEpoch', 'vaultSecretName', 'vaultReference', 'expiresAt'])
  const subscriptionId = id(row.subscriptionId), credentialId = id(row.credentialId)
  if (!Number.isSafeInteger(row.credentialEpoch) || (row.credentialEpoch as number) < 1) refused()
  return Object.freeze({ subscriptionId, credentialId, credentialEpoch: row.credentialEpoch as number,
    ...pointer(row, subscriptionId, credentialId), expiresAt: row.expiresAt === null ? null : date(row.expiresAt) })
}
