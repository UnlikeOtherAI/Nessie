import { createHash } from 'node:crypto'
import { canonicalExecutorJson } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import { DEV_T3_GRANT, isDevThreadGrant } from './dev-t3-grant.js'
import { mcpRegistryDescriptorFingerprint } from './mcp-registry-descriptor.js'
import { isMcpOperationAllowed } from './mcp-tool-access.js'

/** Read exactly the direct descriptor-bound grant that Accounts updates. */
export const devThreadGrantees = async (
  prisma: Prisma.TransactionClient, instanceId: string, organizationId: string,
) => {
  const row = await prisma.toolRegistryEntry.findFirst({
    where: { mcpInstanceId: instanceId, organizationId, toolId: `mcp:${instanceId}:${DEV_T3_GRANT.name}`,
      enabled: true, status: 'active' },
    include: { grants: { where: { roleId: null }, select: { agentId: true, config: true, state: true,
      agent: { select: { toolPolicy: true } } } } },
  })
  if (!row || !isDevThreadGrant(row.metadata)) return []
  const digest = mcpRegistryDescriptorFingerprint(row, DEV_T3_GRANT.name)
  return row.grants.flatMap(grant => {
    const policy = grant.agent?.toolPolicy
    if (!grant.agentId || !policy || typeof policy !== 'object' || Array.isArray(policy)) return []
    return isMcpOperationAllowed(policy as Record<string, boolean>, row.id, 'user', row.metadata,
      [grant], grant.agentId, digest) ? [grant.agentId] : []
  })
}

type LaunchScope = { organizationId: string; agentId: string; workId: string }
const digest = (value: unknown) => createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')

/** What the trigger lets a session do. Better instructions reach a running session as messages, and a new
 * sign-in of the same person changes no permission, so neither one stops it. */
const triggerAuthority = ({ config, ...trigger }: { config: Prisma.JsonValue } & Record<string, unknown>) => {
  const { authorizerOrigin, ...settings } = config as Record<string, unknown>
  const origin = { ...authorizerOrigin as Record<string, unknown> | undefined }
  delete settings.instructions
  delete origin.uoaIdentity
  return { ...trigger, settings, origin }
}

async function currentGrant(tx: Prisma.TransactionClient, scope: LaunchScope, instanceId: string) {
  const { organizationId, agentId } = scope
  const [grant, work, allowed] = await Promise.all([
    tx.toolGrant.findFirst({ where: { agentId, roleId: null,
      tool: { mcpInstanceId: instanceId, organizationId, toolId: `mcp:${instanceId}:${DEV_T3_GRANT.name}` } },
    select: { id: true, updatedAt: true } }),
    tx.agentTicketWork.findFirst({ where: { id: scope.workId,
      trigger: { enabled: true, status: 'active', retiredAt: null, type: 'ticket_changed', agentId } },
      select: { trigger: { select: { id: true, launchRevision: true, agentId: true, type: true, config: true,
        targetChannelId: true, targetThreadId: true, scopeProjectId: true, scopeBoardId: true,
        personalInferenceAuthorizationRevision: true } } } }),
    devThreadGrantees(tx, instanceId, organizationId),
  ])
  if (!grant || !work?.trigger || !allowed.includes(agentId)) return null
  const { launchRevision, ...trigger } = work.trigger
  const tool = [grant.id, grant.updatedAt.toISOString()]
  return { current: digest([...tool, triggerAuthority(trigger)]), triggerId: trigger.id, launchRevision,
    grantUpdatedAt: grant.updatedAt,
    atRevision: (revision: string) => digest([...tool, trigger.id, revision]) }
}

/** `revision` is how sessions started before the trigger's authority was compared recorded their grant. */
export async function ticketLaunchGrants(tx: Prisma.TransactionClient, scope: LaunchScope, instanceId: string) {
  const grant = await currentGrant(tx, scope, instanceId)
  return grant && { current: grant.current, revision: grant.atRevision(grant.launchRevision),
    triggerId: grant.triggerId, launchRevision: grant.launchRevision, grantUpdatedAt: grant.grantUpdatedAt }
}

/** History only. Both receipts must bind the same live descriptor grant, including its update time.
 * Never add an older revision to the launch, read, send or handoff grants above. */
export async function matchesArchiveDelivery(tx: Prisma.TransactionClient, scope: LaunchScope, instanceId: string,
  proof: { triggerId: string; launchRevision: string; previous: string; replacement: string }) {
  const grant = await currentGrant(tx, scope, instanceId)
  return !!grant && grant.triggerId === proof.triggerId && !!proof.launchRevision
    && grant.launchRevision !== proof.launchRevision && proof.replacement === grant.current
    && proof.previous === grant.atRevision(proof.launchRevision)
}

/** History only. Prior trigger configs are not retained, so the old grant digest
 * cannot be recomputed. This confirms the predecessor Computer's live descriptor
 * grant was not edited after launch and the trigger's launch revision moved on. */
export async function matchesRotatedArchiveDelivery(tx: Prisma.TransactionClient, scope: LaunchScope,
  instanceId: string, proof: { triggerId: string; launchRevision: string; createdAt: Date }) {
  const grant = await currentGrant(tx, scope, instanceId)
  return !!grant && grant.triggerId === proof.triggerId && !!proof.launchRevision
    && grant.launchRevision !== proof.launchRevision && grant.grantUpdatedAt <= proof.createdAt
}
