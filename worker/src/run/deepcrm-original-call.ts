import type { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { freshTeamAuthority, recheckOriginalMcpExecution, type OriginalMcpExecution } from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'

import type { DeepCrmRunFacts, DeepCrmSigner, DeepCrmTeamFacts } from './deepcrm-call.js'
import { isManagedDeepCrmRow, loadFreshRegistryRow, mcpRegistryRowSelect, stringRecord } from './mcp-registry-row.js'
import { FatalToolExecutionError } from './tool-execution-errors.js'
import { captureWorkerClaimOperation } from '../authority/claim-context.js'

declare const originalDeepCrmCall: unique symbol
export type OriginalDeepCrmCall = Readonly<{ [originalDeepCrmCall]: true }>
type Capture = Readonly<{
  prisma: PrismaClient
  execution: OriginalMcpExecution
  actorContext: AuthorizedActionContext
  agentId: string
  organizationId: string
  run: DeepCrmRunFacts
  team: DeepCrmTeamFacts
  mcpUrl: string
  target: Readonly<{ registryEntryId: string; tool: string; fingerprint: string }>
}>
type Proof = Readonly<{ capture: Capture; organizationRole: string | null; teamRole: string | null;
  enablement: Readonly<{ id: string; generation: bigint; sourceRef: string | null; sourceFence: string | null }> }>
type Retained = Proof & Readonly<{ read: ReturnType<typeof captureWorkerClaimOperation> }>
// Object provenance only, never cross-replica authority; each use refreshes its original native source and DB grants.
// eslint-disable-next-line no-restricted-syntax
const originals = new WeakMap<object, Retained>()
const roleClass = (role: string | null) => isAdminRole(role) ? 'administrator' : role
const retired = (): never => { throw new FatalToolExecutionError('ORIGINAL_DEEPCRM_CALL_RETIRED') }

/** A selected row is a filter, never authority: only the sealed original job and actual current grants admit it. */
const recheck = async (capture: Capture, retained?: Proof, signer?: DeepCrmSigner): Promise<Proof> => {
  const { prisma, execution, team, run } = capture
  if (loadConfig({ argv: [] }).integrations.deepCrmMcpUrl !== capture.mcpUrl) return retired()
  const parents = await recheckOriginalMcpExecution(execution)
  if (!parents.userId || parents.organizationId !== capture.organizationId || parents.teamId !== team.teamId
    || parents.agentId !== capture.agentId || parents.runId !== run.runId || parents.taskId !== run.taskId
    || parents.threadId !== run.threadId || parents.channelId !== run.channel.id) retired()
  const authority = await freshTeamAuthority()
  const identity = authority.uoaIdentity
  if (authority.scope.principalKind !== 'user' || authority.scope.principalId !== parents.userId
    || !identity || identity.organizationId !== team.externalOrgId
    || identity.teamId !== team.externalTeamId
    || (signer && (identity.subject !== signer.subject
      || identity.tokenVersion !== signer.tokenVersion))) return retired()
  const organizationRole = roleClass(authority.organizationRole), teamRole = roleClass(authority.teamRole)
  if (retained && (retained.organizationRole !== organizationRole || retained.teamRole !== teamRole)) retired()
  const { fresh, exposed } = await loadFreshRegistryRow(prisma, {
    organizationId: capture.organizationId, actorContext: capture.actorContext,
    runtimeContext: { agentId: capture.agentId, agentKind: 'shared', channelId: parents.channelId },
    select: mcpRegistryRowSelect(capture.agentId), execution,
  }, capture.target)
  if (!fresh || !exposed || !isManagedDeepCrmRow(fresh) || fresh.mcpInstanceId !== team.instanceId
    || fresh.mcpInstance?.scopeType !== 'team' || fresh.mcpInstance.scopeId !== team.teamId
    || stringRecord(fresh.mcpInstance.catalogEntry.defaultTransportConfig).url !== capture.mcpUrl) retired()
  const enabled = await prisma.productTeamEnablement.findFirst({ where: {
    organizationId: parents.organizationId, teamId: parents.teamId, productSlug: 'deep-crm', enabled: true,
    externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId,
  }, select: { id: true, sourceAuthorityGeneration: true, sourceAuthorityRef: true, sourceAuthorityFence: true } })
  const after = await freshTeamAuthority()
  await recheckOriginalMcpExecution(execution)
  if (loadConfig({ argv: [] }).integrations.deepCrmMcpUrl !== capture.mcpUrl
    || !enabled || roleClass(after.organizationRole) !== organizationRole || roleClass(after.teamRole) !== teamRole
    || !after.uoaIdentity || after.uoaIdentity.subject !== identity.subject
    || after.uoaIdentity.tokenVersion !== identity.tokenVersion) return retired()
  const enablement = Object.freeze({ id: enabled.id, generation: enabled.sourceAuthorityGeneration,
    sourceRef: enabled.sourceAuthorityRef, sourceFence: enabled.sourceAuthorityFence })
  if (retained && (retained.enablement.id !== enablement.id || retained.enablement.generation !== enablement.generation
    || retained.enablement.sourceRef !== enablement.sourceRef
    || retained.enablement.sourceFence !== enablement.sourceFence)) retired()
  return Object.freeze({ capture, organizationRole, teamRole, enablement })
}

/** Worker-internal capture from the offered row; no copied object or source tuple can mint this brand. */
export const captureOriginalDeepCrmCall = async (input: Capture): Promise<OriginalDeepCrmCall> => {
  // This genuine current claim operation is privately retained, never supplied
  // by callers. Each read renews the same original source before installing it.
  const read = captureWorkerClaimOperation()
  const capture = Object.freeze({ ...input, target: Object.freeze({ ...input.target }),
    team: Object.freeze({ ...input.team }),
    run: Object.freeze({ ...input.run, channel: Object.freeze({ ...input.run.channel }) }) })
  const retained = await read(() => recheck(capture)).catch(retired)
  const original = Object.freeze({}) as OriginalDeepCrmCall
  originals.set(original, Object.freeze({ ...retained, read }))
  return original
}

/** The same actual row, source, role, bytes, placement and original signer survive every continuation. */
export const recheckOriginalDeepCrmCall = async (
  original: OriginalDeepCrmCall, signer?: DeepCrmSigner,
): Promise<void> => {
  const retained = originals.get(original)
  if (!retained) return retired()
  await retained.read(() => recheck(retained.capture, retained, signer)).catch(retired)
}
