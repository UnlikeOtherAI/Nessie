import type { Prisma } from '@prisma/client'
import { requireAdmittedTeamScope, TeamScopeError, type TeamScopeAdmission } from './team-data-scope.js'

declare const originalUse: unique symbol
export type OriginalMcpCredentialUse = Readonly<{
  useReceiptId: string; instanceId: string; credentialRef: string
  credentialMintId: string; credentialEpoch: string; triggerId: string | null
  readonly [originalUse]: true
}>
type Client = Pick<Prisma.TransactionClient, '$queryRawUnsafe'>
const sources = new WeakMap<object, TeamScopeAdmission>()
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const refused = (): never => { throw new TeamScopeError('The original MCP credential use was refused.') }
const original = () => {
  const scope = requireAdmittedTeamScope()
  if (scope.principalKind !== 'user' || !['human_session', 'job_claim'].includes(scope.authorityKind)) refused()
  return scope
}

/** The database proves actual selection, original claim ancestry, mint and bytes epoch. */
export const captureOriginalMcpCredentialUse = async (
  db: Client, input: Readonly<{ instanceId: string; credentialRef: string; triggerId?: string | null }>,
): Promise<OriginalMcpCredentialUse> => {
  const scope = original()
  if (!uuid.test(input.instanceId) || typeof input.credentialRef !== 'string' || !input.credentialRef
    || input.credentialRef.length > 1_000 || (input.triggerId != null && !uuid.test(input.triggerId))) refused()
  const results = await db.$queryRawUnsafe<Array<{ result: unknown }>>(
    'SELECT security.capture_original_mcp_credential_use($1::jsonb) AS result', JSON.stringify(input),
  )
  const row = results[0]?.result
  if (results.length !== 1 || !row || typeof row !== 'object' || Array.isArray(row)) refused()
  const value = row as Record<string, unknown>
  const fields = ['useReceiptId', 'instanceId', 'credentialRef', 'credentialMintId', 'credentialEpoch', 'triggerId']
  if (Object.keys(value).length !== fields.length || fields.some((field) => !(field in value))
    || ['useReceiptId', 'instanceId', 'credentialMintId', 'credentialEpoch'].some((field) =>
      typeof value[field] !== 'string' || !uuid.test(value[field] as string))
    || value.instanceId !== input.instanceId || value.credentialRef !== input.credentialRef
    || value.triggerId !== (input.triggerId ?? null)) refused()
  const receipt = Object.freeze({ ...value }) as OriginalMcpCredentialUse
  sources.set(receipt, scope)
  return receipt
}

/** A copied projection, replacement source or refreshed bytes cannot renew this original use. */
export const assertOriginalMcpCredentialUse = async (db: Client, receipt: OriginalMcpCredentialUse): Promise<void> => {
  const scope = original(), source = sources.get(receipt)
  if (!source) return refused()
  for (const field of ['organizationId', 'teamId', 'principalKind', 'principalId', 'subjectVersion',
    'authorityKind', 'authorityRef', 'authorityFence', 'externalOrganizationId', 'externalTeamId'] as const) {
    if (scope[field] !== source[field]) refused()
  }
  const result = await db.$queryRawUnsafe<Array<{ active: boolean }>>(
    'SELECT security.assert_original_mcp_credential_use($1::uuid) AS active', receipt.useReceiptId,
  )
  if (result.length !== 1 || result[0]?.active !== true) refused()
}
