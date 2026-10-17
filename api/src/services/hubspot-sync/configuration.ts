import { Prisma, type PrismaClient } from '@prisma/client'
import { createMcpSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { UoaEntitlementAuthorizationError, type EncryptionKeyRing } from '@nessie/runtime'
import { readUoaTeamName } from '@nessie/team-admin'
import {
  HUBSPOT_SYNC_GROUPS,
  HubSpotSyncConfigSchema,
  HubSpotSyncSettingsSchema,
  type AuthorizedActionContext,
  type HubSpotSyncConfig,
  type HubSpotSyncConnectSchema,
  type HubSpotSyncGroup,
} from '@nessie/schemas'
import type { z } from 'zod'

import { visibleCommsTeamIds } from '../comms/access.js'
import { createDeepCrmHumanCall } from '../comms/deepcrm-human-call.js'
import { customerViewer, type DeepCrmConnection } from '../comms/customer-provider-resolution.js'
import { probeHubSpotPortalId } from '../comms/hubspot-customer.js'
import { resolveHubSpotPersonalKey, type HubSpotPersonalKeyResolver } from '../comms/hubspot-personal-key.js'
import { canConfigureTeamCrm } from '../deepcrm-readiness.js'
import { createDeepCrmSyncProvider } from './deepcrm.js'
import { createHubSpotSyncProvider, throwHubSpotSyncFailure } from './hubspot.js'
import { validateFieldMapping } from './mapping.js'
import { defaultSyncConfig } from './defaults.js'
import {
  HubSpotSyncError,
  isActivity,
  REFERENCE_ATTRIBUTE,
  HUBSPOT_REFERENCE,
  type SyncProvider,
  type SchemaField,
} from './protocol.js'
import { auditSync, connected, runDto, withSyncLock, type SyncScope } from './scope.js'

export type SyncDependencies = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRing
  deepCrm: DeepCrmConnection
  providers?: (
    scope: SyncScope,
    beforeWrite?: () => Promise<void>,
  ) => Promise<{ hubspot: SyncProvider; deepcrm: SyncProvider }>
  probeConnection?: (token: string) => Promise<string>
  resolvePersonalKey?: HubSpotPersonalKeyResolver
  readTeamName?: typeof readUoaTeamName
}
/**
 * The bearer a connected team's HubSpot is read with: its stored token, or,
 * for a personal access key, the token that key is exchanged for, held to the
 * portal the connection was confirmed for. Sync and the contact import both
 * read HubSpot through this one resolution.
 */
export const resolveSyncHubSpotToken = async (
  deps: Pick<SyncDependencies, 'prisma' | 'encryptionKeyRing' | 'resolvePersonalKey'>,
  connection: { connectionRef: string; portalId: string },
): Promise<string> => {
  let token = await createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing).resolve(
    connection.connectionRef,
  )
  if (!token) throw new HubSpotSyncError('HUBSPOT_RECONNECT_REQUIRED')
  if (connection.connectionRef.startsWith('secret_hubspot_sync_personal_')) {
    try {
      const exchanged = await (deps.resolvePersonalKey ?? resolveHubSpotPersonalKey)(token)
      if (exchanged.portalId !== connection.portalId) throw new HubSpotSyncError('HUBSPOT_PORTAL_MISMATCH')
      token = exchanged.accessToken
    } catch (error) {
      throwHubSpotSyncFailure(error)
    }
  }
  return token
}
export const syncProviders = async (
  deps: SyncDependencies,
  scope: SyncScope,
  beforeWrite?: () => Promise<void>,
) => {
  const connection = connected(scope)
  if (deps.providers) return deps.providers(scope, beforeWrite)
  const token = await resolveSyncHubSpotToken(deps, connection)
  const call = createDeepCrmHumanCall({
    connection: deps.deepCrm,
    viewer: customerViewer(scope.actor, scope.actor.actionContext.requestId),
    team: { externalOrgId: scope.team.externalOrgId!, externalTeamId: scope.team.externalTeamId! },
  })
  return {
    hubspot: createHubSpotSyncProvider(token, undefined, beforeWrite),
    deepcrm: createDeepCrmSyncProvider(async (tool, args) => {
      if (
        beforeWrite &&
        !['crm_schema_get', 'crm_records_query', 'crm_record_get', 'crm_links_list'].includes(tool)
      )
        await beforeWrite()
      return call(tool, args)
    }),
  }
}
export const syncSettings = async (deps: SyncDependencies, actor: AuthorizedActionContext) => {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId)
    throw new HubSpotSyncError('HUMAN_REQUIRED', 403)
  const ids = await visibleCommsTeamIds(deps.prisma, actor)
  const teams = await deps.prisma.team.findMany({
    where: { id: { in: ids }, project: { organizationId: actor.tenant.organizationId } },
    select: { id: true, name: true, externalOrgId: true, externalTeamId: true },
    orderBy: { name: 'asc' },
  })
  const result = []
  for (const team of teams) {
    const [connection, authority] = await Promise.all([
      deps.prisma.hubspotSyncConnection.findUnique({
        where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId: team.id } },
      }),
      deps.prisma.commsCrmAuthority.findUnique({
        where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId: team.id } },
        select: { provider: true, providerAccountId: true },
      }),
    ])
    const run = connection
      ? await deps.prisma.hubspotSyncRun.findFirst({
          where: { connectionId: connection.id },
          orderBy: { createdAt: 'desc' },
        })
      : null
    let name = team.name
    if (team.externalOrgId || team.externalTeamId) {
      const identity = actor.actionContext.uoaIdentity
      if (!team.externalOrgId || !team.externalTeamId || !identity
        || actor.tenant.teamId !== team.id || identity.organizationId !== team.externalOrgId
        || identity.teamId !== team.externalTeamId) throw new UoaEntitlementAuthorizationError('denied')
      name = await (deps.readTeamName ?? readUoaTeamName)(
        { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }, identity,
      )
    }
    result.push({
      id: team.id,
      name,
      canConfigure: canConfigureTeamCrm(actor, team.externalTeamId),
      deepCrmAvailable: Boolean(deps.deepCrm.identity),
      linkedToUoa: Boolean(team.externalOrgId && team.externalTeamId),
      canReuseConnection: authority?.provider === 'hubspot' && Boolean(authority.providerAccountId),
      connection: connection
        ? {
            portalId: connection.portalId,
            connected: connection.connected,
            config: HubSpotSyncConfigSchema.parse(connection.config),
          }
        : null,
      run: run ? await runDto(deps.prisma, run, actor.actor.actorId) : null,
    })
  }
  return HubSpotSyncSettingsSchema.parse({ teams: result })
}

const retireOwnSecret = async (tx: Prisma.TransactionClient, ref: string): Promise<void> => {
  if (
    ref.startsWith('secret_hubspot_sync_') &&
    !(await tx.hubspotSyncConnection.count({ where: { connectionRef: ref, connected: true } }))
  ) {
    await tx.mcpOAuthSecret.deleteMany({ where: { ref } })
  }
}
export const connectSync = async (
  deps: SyncDependencies,
  scope: SyncScope,
  body: z.infer<typeof HubSpotSyncConnectSchema>,
) => {
  if (!scope.team.externalOrgId || !scope.team.externalTeamId) throw new HubSpotSyncError('UOA_TEAM_REQUIRED')
  let ref: string | undefined
  let token: string
  if (body.source === 'clients_connection') {
    const authority = await deps.prisma.commsCrmAuthority.findUnique({
      where: {
        organizationId_teamId: { organizationId: scope.actor.tenant.organizationId, teamId: scope.team.id },
      },
    })
    if (authority?.provider !== 'hubspot' || !authority.providerAccountId)
      throw new HubSpotSyncError('HUBSPOT_CONNECTION_REQUIRED')
    ref = authority.connectionRef
    const resolved = await createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing).resolve(ref)
    if (!resolved) throw new HubSpotSyncError('HUBSPOT_RECONNECT_REQUIRED')
    token = resolved
  } else token = body.source === 'personal_access_key' ? body.personalAccessKey : body.accessToken
  let portalId: string
  try {
    const exchanged = body.source === 'personal_access_key'
      ? await (deps.resolvePersonalKey ?? resolveHubSpotPersonalKey)(token)
      : null
    portalId = await (
      deps.probeConnection ??
      (async (credential: string) => {
        const portal = await probeHubSpotPortalId({ accessToken: credential })
        await createHubSpotSyncProvider(credential).list('contacts', ['firstname', 'lastname'])
        return portal
      })
    )(exchanged?.accessToken ?? token)
    if (exchanged && exchanged.portalId !== portalId) throw new HubSpotSyncError('HUBSPOT_PORTAL_MISMATCH')
  } catch (error) {
    throwHubSpotSyncFailure(error)
  }
  await withSyncLock(deps.prisma, scope, async (tx) => {
    const current = await tx.hubspotSyncConnection.findUnique({
      where: {
        organizationId_teamId: { organizationId: scope.actor.tenant.organizationId, teamId: scope.team.id },
      },
    })
    if (
      current &&
      current.portalId !== portalId &&
      ((await tx.hubspotSyncLink.count({ where: { connectionId: current.id } })) ||
        (await tx.hubspotSyncItem.count({
          where: { run: { connectionId: current.id }, operation: { not: Prisma.DbNull } },
        })))
    ) {
      throw new HubSpotSyncError('HUBSPOT_PORTAL_MISMATCH')
    }
    if (current)
      await tx.hubspotSyncRun.updateMany({
        where: { connectionId: current.id, state: { notIn: ['completed', 'stopped', 'failed'] } },
        data: { state: 'stopped', leaseToken: null, leaseUntil: null },
      })
    const connectionRef =
      ref ??
      (await createPgSecretStore(tx, deps.encryptionKeyRing, {
        refPrefix: body.source === 'personal_access_key' ? 'secret_hubspot_sync_personal_' : 'secret_hubspot_sync_',
      }).put({
        accessToken: token,
      }))
    const saved = await tx.hubspotSyncConnection.upsert({
      where: {
        organizationId_teamId: { organizationId: scope.actor.tenant.organizationId, teamId: scope.team.id },
      },
      create: {
        organizationId: scope.actor.tenant.organizationId,
        teamId: scope.team.id,
        portalId,
        connectionRef,
        config: defaultSyncConfig() as Prisma.InputJsonValue,
      },
      update: { portalId, connectionRef, connected: true },
    })
    if (current && current.connectionRef !== connectionRef) await retireOwnSecret(tx, current.connectionRef)
    await auditSync(tx, scope, 'integration.hubspot_sync.changed', saved.id, {
      change: 'connected',
      portalId,
    })
  })
}
export const disconnectSync = async (deps: SyncDependencies, scope: SyncScope) => {
  const connection = connected(scope)
  await withSyncLock(deps.prisma, scope, async (tx) => {
    await tx.hubspotSyncRun.updateMany({
      where: { connectionId: connection.id, state: { notIn: ['completed', 'stopped', 'failed'] } },
      data: { state: 'stopped', leaseToken: null, leaseUntil: null },
    })
    await tx.hubspotSyncConnection.update({ where: { id: connection.id }, data: { connected: false } })
    await retireOwnSecret(tx, connection.connectionRef)
    await auditSync(tx, scope, 'integration.hubspot_sync.changed', connection.id, { change: 'disconnected' })
  })
}
export const validateGroup = (
  group: HubSpotSyncGroup,
  config: NonNullable<HubSpotSyncConfig['groups'][HubSpotSyncGroup]>,
  schema: { hubspot: SchemaField[]; deepcrm: SchemaField[] },
): void => {
  if (config.direction === 'off') return
  if (!config.fields.length) throw new HubSpotSyncError('FIELD_MAPPING_REQUIRED')
  for (const field of config.fields) {
    validateFieldMapping(field, config.direction, schema)
    const deep = schema.deepcrm.find((attr) => attr.key === field.deepcrm)
    if (!deep || ['actor_reference', 'record_reference', 'timestamp_system'].includes(deep.type))
      throw new HubSpotSyncError('FIELD_MAPPING_INVALID')
    if (config.direction !== 'to_hubspot' && !deep.writable) throw new HubSpotSyncError('FIELD_NOT_WRITABLE')
    if (field.codec === 'currency' && !field.currency) throw new HubSpotSyncError('CURRENCY_REQUIRED')
    if (field.codec === 'name' && field.hubspot.length !== 2)
      throw new HubSpotSyncError('NAME_MAPPING_REQUIRED')
    if (
      field.deepcrm === 'external_ref' ||
      field.deepcrm === REFERENCE_ATTRIBUTE ||
      field.hubspot.includes(HUBSPOT_REFERENCE)
    ) {
      throw new HubSpotSyncError('FIELD_MAPPING_INVALID')
    }
    if (
      config.direction === 'both' &&
      new Set(field.options.map((option) => option.deepcrm)).size !== field.options.length
    ) {
      throw new HubSpotSyncError('OPTION_MAPPING_AMBIGUOUS')
    }
    for (const key of field.hubspot) {
      const attr = schema.hubspot.find((candidate) => candidate.key === key)
      if (!attr || (config.direction !== 'from_hubspot' && !attr.writable))
        throw new HubSpotSyncError('FIELD_MAPPING_INVALID')
    }
  }
  if (
    config.direction !== 'to_hubspot' &&
    schema.deepcrm.some(
      (attr) =>
        attr.required && attr.key !== 'kind' && !config.fields.some((field) => field.deepcrm === attr.key),
    )
  )
    throw new HubSpotSyncError('REQUIRED_FIELD_UNMAPPED')
  if (
    group === 'emails' &&
    !config.fields.some(
      (field) =>
        field.deepcrm === 'hubspot_email_metadata' &&
        field.codec === 'json' &&
        field.hubspot.length === 1 &&
        field.hubspot[0] === 'hubspot_email_metadata',
    )
  ) {
    throw new HubSpotSyncError('EMAIL_METADATA_MAPPING_REQUIRED')
  }
  if (
    isActivity(group) &&
    !config.fields.some(
      (field) =>
        field.deepcrm === 'occurred_at' && field.codec === 'datetime' && field.hubspot[0] === 'hs_timestamp',
    )
  )
    throw new HubSpotSyncError('ACTIVITY_DATE_REQUIRED')
  if (
    ['tasks', 'notes', 'calls', 'meetings', 'emails'].includes(group) &&
    !config.fields.some((field) => field.hubspot[0] === 'hs_timestamp' && field.codec === 'datetime')
  )
    throw new HubSpotSyncError('ACTIVITY_DATE_REQUIRED')
}
export const saveSyncConfig = async (deps: SyncDependencies, scope: SyncScope, config: HubSpotSyncConfig) => {
  const connection = connected(scope)
  const providers = await syncProviders(deps, scope)
  for (const group of HUBSPOT_SYNC_GROUPS.filter((entry) => config.groups[entry]?.direction !== 'off')) {
    const [hubspot, deepcrm] = await Promise.all([
      providers.hubspot.schema(group),
      providers.deepcrm.schema(group),
    ])
    validateGroup(group, config.groups[group]!, { hubspot, deepcrm })
  }
  await withSyncLock(deps.prisma, scope, async (tx) => {
    if (
      !(await tx.hubspotSyncConnection.findFirst({
        where: { id: connection.id, connected: true, connectionRef: connection.connectionRef },
      }))
    ) {
      throw new HubSpotSyncError('CONFIGURATION_CHANGED')
    }
    if (
      await tx.hubspotSyncItem.count({
        where: {
          run: { connectionId: connection.id },
          operation: { not: Prisma.DbNull },
        },
      })
    )
      throw new HubSpotSyncError('UNRECONCILED_DELIVERY')
    await tx.hubspotSyncRun.updateMany({
      where: { connectionId: connection.id, state: { notIn: ['completed', 'stopped', 'failed'] } },
      data: { state: 'stopped', leaseToken: null, leaseUntil: null },
    })
    await tx.hubspotSyncConnection.update({
      where: { id: connection.id },
      data: { config: config as Prisma.InputJsonValue },
    })
    await auditSync(tx, scope, 'integration.hubspot_sync.changed', connection.id, {
      change: 'configured',
      directions: Object.fromEntries(
        HUBSPOT_SYNC_GROUPS.map((group) => [group, config.groups[group]!.direction]),
      ),
    })
  })
}
