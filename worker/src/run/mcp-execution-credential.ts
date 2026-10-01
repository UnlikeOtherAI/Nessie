import { managedIntegrationCatalogSelect, resolveCredentialRefWithSource,
  type CredentialRefResolution, type SecretResolver } from '@nessie/mcp-manage'
import { assertOriginalMcpCredentialUse, captureOriginalMcpCredentialUse, recheckOriginalMcpExecution,
  type OriginalMcpCredentialUse, type OriginalMcpExecution } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { FatalToolExecutionError } from './tool-execution-errors.js'
import { isManagedDeepWaterCatalog } from './deepwater-ledger-transport.js'

type ExecutionMcpCredential = Readonly<CredentialRefResolution & {
  secret: string | null; use: OriginalMcpCredentialUse | null
}>

/** Pins the actual original selection before retaining any plaintext across an await. */
export const resolveExecutionMcpCredential = async (
  prisma: PrismaClient, execution: OriginalMcpExecution, secretResolver: SecretResolver,
  instance: { id: string; credentialRef: string | null; managedDeepWater: boolean },
): Promise<ExecutionMcpCredential> => {
  try {
    const parents = await recheckOriginalMcpExecution(execution)
    const requireManagedPlacement = async () => {
      const current = await prisma.mcpServerInstance.findFirst({ where: {
        id: instance.id, organizationId: parents.organizationId, teamId: parents.teamId, lifecycleState: 'active',
      }, select: { credentialRef: true, catalogEntry: { select: managedIntegrationCatalogSelect } } })
      await recheckOriginalMcpExecution(execution)
      if (!current || !isManagedDeepWaterCatalog(current.catalogEntry)
        || current.credentialRef !== 'LEDGER_PROXY_TOKEN' || instance.credentialRef !== current.credentialRef) {
        throw new TeamScopeError('The actual original first-party credential placement is required.')
      }
    }
    if (instance.managedDeepWater) await requireManagedPlacement()
    const credential = instance.managedDeepWater
      ? { credentialRef: instance.credentialRef, source: 'instance_default' as const }
      : await resolveCredentialRefWithSource(prisma, instance.id, {
        userId: parents.userId, agentId: parents.agentId, organizationId: parents.organizationId,
      }, execution)
    await recheckOriginalMcpExecution(execution)
    const use = !instance.managedDeepWater && credential.credentialRef
      ? await captureOriginalMcpCredentialUse({ instanceId: instance.id, credentialRef: credential.credentialRef,
        triggerId: parents.triggerId })
      : null
    await assertExecutionMcpCredential(execution, use)
    const secret = credential.credentialRef ? await secretResolver.resolve(credential.credentialRef) : null
    await assertExecutionMcpCredential(execution, use)
    if (instance.managedDeepWater) await requireManagedPlacement()
    return Object.freeze({ ...credential, secret, use })
  } catch (error) {
    if (error instanceof TeamScopeError) throw new FatalToolExecutionError('ORIGINAL_MCP_CREDENTIAL_USE_RETIRED')
    throw error
  }
}

/** A changed byte epoch cannot authorize a retained tool schema or provider result. */
export const assertExecutionMcpCredential = async (
  execution: OriginalMcpExecution, use: OriginalMcpCredentialUse | null,
): Promise<void> => {
  try {
    await recheckOriginalMcpExecution(execution)
    if (use) await assertOriginalMcpCredentialUse(use)
  } catch (error) {
    if (error instanceof TeamScopeError) throw new FatalToolExecutionError('ORIGINAL_MCP_CREDENTIAL_USE_RETIRED')
    throw error
  }
}
