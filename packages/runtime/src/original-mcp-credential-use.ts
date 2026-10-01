import { getPrismaClient, TeamScopeError } from '@nessie/db'
import { z } from 'zod'

import { currentTeamAuthority, freshTeamAuthority, withoutTeamAuthority, withTeamAuthority } from './team-authority-context.js'
import { assertTeamAdmission, type TeamAdmission } from './team-admission.js'
import { readOriginalMcpExecution, recheckOriginalMcpExecution, type OriginalMcpExecution } from './original-mcp-execution.js'

const projectionSchema = z.object({
  useReceiptId: z.string().uuid(), instanceId: z.string().uuid(), credentialRef: z.string().min(1),
  credentialMintId: z.string().uuid(), credentialEpoch: z.string().uuid(), triggerId: z.string().uuid().nullable(),
}).strict()
export type OriginalMcpCredentialUseProjection = Readonly<z.infer<typeof projectionSchema>>
declare const originalUse: unique symbol
export type OriginalMcpCredentialUse = Readonly<{ [originalUse]: true }>
type RetainedUse = Readonly<{ original: TeamAdmission; projection: OriginalMcpCredentialUseProjection;
  execution: OriginalMcpExecution | null }>
const uses = new WeakMap<object, RetainedUse>()

const requireSameOriginal = (original: TeamAdmission, current = currentTeamAuthority()): void => {
  if (!current) throw new TeamScopeError()
  assertTeamAdmission(original)
  assertTeamAdmission(current)
  const a = original.scope, b = current.scope
  if (a.organizationId !== b.organizationId || a.teamId !== b.teamId
    || a.principalKind !== b.principalKind || a.principalId !== b.principalId
    || a.authorityKind !== b.authorityKind || a.authorityRef !== b.authorityRef
    || a.authorityFence !== b.authorityFence || a.subjectVersion !== b.subjectVersion
    || a.externalOrganizationId !== b.externalOrganizationId || a.externalTeamId !== b.externalTeamId) {
    throw new TeamScopeError('Another original source cannot adopt the credential use.')
  }
}
const recheckSource = async (
  original: TeamAdmission, execution: OriginalMcpExecution | null,
): Promise<TeamAdmission> => {
  requireSameOriginal(original)
  const captured = await withoutTeamAuthority(() => original.refresh())
  requireSameOriginal(original, captured)
  const fresh = await freshTeamAuthority()
  requireSameOriginal(original, fresh)
  if (execution) await recheckOriginalMcpExecution(execution)
  requireSameOriginal(original)
  return fresh
}

/** Pins the actual DB-selected credential before any secret resolver or provider await. */
export const captureOriginalMcpCredentialUse = async (input: {
  instanceId: string; credentialRef: string; triggerId?: string | null
}): Promise<OriginalMcpCredentialUse> => {
  const original = currentTeamAuthority()
  if (!original || !['human_session', 'job_claim'].includes(original.scope.authorityKind)
    || !['user', 'agent'].includes(original.scope.principalKind)) {
    throw new TeamScopeError('An original executable source is required for a credential use.')
  }
  const parsed = z.object({ instanceId: z.string().uuid(), credentialRef: z.string().min(1),
    triggerId: z.string().uuid().nullable().optional() }).strict().parse(input)
  const execution = original.scope.authorityKind === 'job_claim' ? await readOriginalMcpExecution() : null
  const fresh = await recheckSource(original, execution)
  const rows = await withoutTeamAuthority(() => withTeamAuthority(fresh,
    async () => await getPrismaClient().$queryRaw<Array<{ value: unknown }>>`
    SELECT security.capture_original_mcp_credential_use(${JSON.stringify(parsed)}::jsonb) AS value
  `)).catch(() => { throw new TeamScopeError('The original credential selection could not be captured.') })
  if (rows.length !== 1) throw new TeamScopeError('The original credential use could not be captured.')
  const projection = Object.freeze(projectionSchema.parse(rows[0]!.value))
  if (projection.instanceId !== parsed.instanceId || projection.credentialRef !== parsed.credentialRef
    || projection.triggerId !== (parsed.triggerId ?? null)) throw new TeamScopeError()
  await recheckSource(original, execution)
  const receipt = Object.freeze({}) as OriginalMcpCredentialUse
  uses.set(receipt, { original, projection, execution })
  await assertOriginalMcpCredentialUse(receipt)
  return receipt
}

/** Rechecks the same original source, actual selection, mint and byte epoch; never follows a successor. */
export const assertOriginalMcpCredentialUse = async (
  receipt: OriginalMcpCredentialUse,
): Promise<OriginalMcpCredentialUseProjection> => {
  const retained = uses.get(receipt)
  if (!retained) throw new TeamScopeError('An actual original credential use is required.')
  try {
    const fresh = await recheckSource(retained.original, retained.execution)
    const rows = await withoutTeamAuthority(() => withTeamAuthority(fresh,
      async () => await getPrismaClient().$queryRaw<Array<{ active: boolean }>>`
      SELECT security.assert_original_mcp_credential_use(${retained.projection.useReceiptId}::uuid) AS active
    `))
    if (rows.length !== 1 || rows[0]!.active !== true) throw new TeamScopeError('The original credential use has retired.')
    await recheckSource(retained.original, retained.execution)
    return retained.projection
  } catch (error) {
    uses.delete(receipt)
    if (error instanceof TeamScopeError) throw error
    throw new TeamScopeError('The original credential use has retired.')
  }
}
