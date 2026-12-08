import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { AppCustomAudience, AuthorizedActionContext } from '@nessie/schemas'
import { assertCatalogLifecycleIsUserManaged } from '../managed-products.js'
import { toRegistryScopeKey } from '../mcp-tool-registry-projection.js'
import { canManageInstanceScope, resolveMcpUserAccess } from '../mcp-user-access.js'
import { customAudienceFields } from './app-custom-audience.js'
import { APP_CONNECT_ERROR_CODES, AppConnectError } from './app-connect-errors.js'

type EditAudience = {
  scopeType: 'team' | 'user' | 'project' | 'channel' | 'custom'
  scopeId?: string
  customAudience?: AppCustomAudience
  accountLabel?: string
}

const refuse = (): never => { throw new AppConnectError(APP_CONNECT_ERROR_CODES.CONNECT_FORBIDDEN,
  'You cannot change the audience of this connection.') }

export async function setAppConnectionAudience(
  prisma: PrismaClient, actor: AuthorizedActionContext, id: string, input: EditAudience,
) {
  const accountLabel = input.accountLabel !== undefined ? input.accountLabel.trim() : undefined
  if (accountLabel !== undefined && (accountLabel.length > 80 || /[\x00-\x1f\x7f]/.test(accountLabel))) {
    throw new AppConnectError(
      APP_CONNECT_ERROR_CODES.SERVER_INVALID,
      'Account label must be up to 80 printable characters.',
    )
  }
  const organizationId = actor.tenant.organizationId
  const userId = actor.actor.actorId
  const teamId = selectedTeamIdOf(actor.tenant)
  if (actor.actor.actorType !== 'user' || !teamId) return refuse()
  const old = await prisma.mcpServerInstance.findFirst({ where: { id, organizationId } })
  if (!old || old.scopeType === 'system' || old.scopeType === 'organization') return refuse()
  await assertCatalogLifecycleIsUserManaged(prisma, old.catalogEntryId)
  const current = await resolveMcpUserAccess(prisma, organizationId, userId, teamId, undefined, actor)
  if (!canManageInstanceScope(current, userId, old.scopeType, old.scopeId)) return refuse()
  const scopeId = input.scopeType === 'custom' ? id : input.scopeType === 'user' ? userId
    : input.scopeType === 'team' ? teamId : input.scopeId
  if (!scopeId || input.scopeType !== 'custom' && !canManageInstanceScope(current, userId, input.scopeType, scopeId)) return refuse()
  const audience = input.scopeType === 'custom' ? await customAudienceFields(prisma, actor, input.customAudience)
    : { audienceTeamId: null, audienceUserIds: [], audienceProjectIds: [], audienceAllProjects: false }
  const moved = old.scopeType !== input.scopeType || old.scopeId !== scopeId
  const sameSet = (left: readonly string[], right: readonly string[]): boolean => {
    if (left.length !== right.length) return false
    const a = [...left].sort()
    const b = [...right].sort()
    return a.every((value, index) => value === b[index])
  }
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${id}::uuid FOR UPDATE`
    const row = await tx.mcpServerInstance.findFirst({ where: { organizationId, id } })
    if (!row || row.updatedAt.getTime() !== old.updatedAt.getTime()) return refuse()
    const access = await resolveMcpUserAccess(tx as PrismaClient, organizationId, userId, teamId, undefined, actor)
    if (!canManageInstanceScope(access, userId, row.scopeType, row.scopeId)
      || !access.teamIds.includes(teamId)) return refuse()
    if (input.scopeType !== 'custom' && !canManageInstanceScope(access, userId, input.scopeType, scopeId)) return refuse()
    const customChanged = input.scopeType === 'custom' && (
      row.audienceTeamId !== audience.audienceTeamId
      || row.audienceAllProjects !== audience.audienceAllProjects
      || !sameSet(row.audienceUserIds, audience.audienceUserIds)
      || !sameSet(row.audienceProjectIds, audience.audienceProjectIds)
    )
    const audienceChanged = moved || customChanged
    let credentialRef = row.credentialRef
    if (moved) {
      // A private credential follows its owner when the connection becomes shared.
      if (row.scopeType === 'user' && credentialRef) {
        const owner = { instanceId: id, principalType: 'user' as const, principalId: row.scopeId }
        await tx.mcpServerCredentialOverride.upsert({ where: { instanceId_principalType_principalId: owner },
          create: { ...owner, credentialRef }, update: { credentialRef } })
        credentialRef = null
      }
      if (input.scopeType === 'user') {
        const personal = await tx.mcpServerCredentialOverride.findUnique({
          where: { instanceId_principalType_principalId: { instanceId: id, principalType: 'user', principalId: userId } },
        })
        credentialRef = personal?.credentialRef ?? null
        if (personal) await tx.mcpServerCredentialOverride.delete({ where: { id: personal.id } })
      }
      await tx.mcpServerCredentialOverride.deleteMany({ where: { instanceId: id, principalType: { not: 'user' } } })
      const scopeKey = toRegistryScopeKey(organizationId, input.scopeType, scopeId)
      await tx.$executeRaw`UPDATE tool_registry_entries SET scope_key = ${scopeKey},
        metadata = COALESCE(metadata, '{}'::jsonb) || '{"requiresExplicitGrant":true}'::jsonb WHERE mcp_instance_id = ${id}::uuid`
      if (row.scopeType === 'user') await tx.toolRegistryEntry.updateMany({
        where: { mcpInstanceId: id, status: 'active' }, data: { status: 'pending_review' },
      })
    }
    if (audienceChanged) {
      await tx.mcpServerInstance.update({ where: { id }, data: {
        ...audience, scopeType: input.scopeType, scopeId, credentialRef, requiresExplicitToolGrant: true,
        ...(accountLabel !== undefined ? { accountLabel } : {}),
      } })
    } else if (accountLabel !== undefined) {
      await tx.mcpServerInstance.update({ where: { id }, data: { accountLabel } })
    }
    return {
      connectionId: id,
      scopeType: input.scopeType,
      scopeId,
      ...(accountLabel !== undefined ? { accountLabel } : {}),
    }
  })
}
