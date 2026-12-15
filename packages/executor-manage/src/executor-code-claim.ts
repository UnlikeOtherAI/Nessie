import type { Executor } from '@prisma/client'
import { ExecutorScopeSchema, type ExecutorPairingClaim } from '@nessie/schemas'
import { canonicalExecutorJson } from './executor-canonical-json.js'
import { pairingDigest } from './executor-code-proof.js'

export type PairingNames = (executor: Executor) => Promise<{
  organization: { id: string; name: string }; team: { id: string; name: string } | null
}>

export const pairingClaimFor = async (
  executor: Executor, claimDigest: string, names: PairingNames,
): Promise<ExecutorPairingClaim> => ({
  executorId: executor.id, machineName: executor.label, ...(await names(executor)), claimDigest,
  scope: ExecutorScopeSchema.parse(executor.scopeKind === 'project'
    ? { kind: 'project', organizationId: executor.organizationId, projectId: executor.projectId }
    : { kind: executor.scopeKind, organizationId: executor.organizationId }),
})

/** A display/recovery identity, never a reconstructed accepted pairing receipt. */
export const connectionClaimDigest = (executor: Executor): string => pairingDigest(canonicalExecutorJson({
  executorId: executor.id, organizationId: executor.organizationId, teamId: executor.pairingTeamId,
}))
