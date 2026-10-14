/**
 * Credential destinations for an agent-card press.
 *
 * The card route owns the one claim/message transaction. This service owns the
 * two destination-specific authorization mirrors, so adding a new destination
 * cannot turn the route into a chain of unrelated credential workflows.
 */

import type { PrismaClient } from '@prisma/client'
import {
  canManageInstanceScope,
  getCatalogEntry,
  getInstance,
  isManagedIntegrationInstance,
  listInstancesVisibleToUser,
  resolveMcpUserAccess,
} from '@nessie/mcp-manage'
import { type AgentCardSpec } from '@nessie/schemas'
import { InfisicalVaultError, type InfisicalSecretNamespace } from './infisical-vault.js'
import {
  canManageSecretScope,
  findLockAboveScope,
  putSecretInVault,
  type VaultSecretWrite,
} from './secret-vault-write.js'
import {
  BrowserbaseCardConnectionError,
  type BrowserbaseCardSecretDeps,
  type PreparedBrowserbaseCardConnection,
  prepareBrowserbaseCardConnection,
} from './browserbase-card-connection.js'
import {
  resolveDashboardActor,
} from '@nessie/dashboard'
import {
  BrowserFieldPlacementError,
  resolveBrowserFieldPlacement,
  type BrowserFieldPlacement,
} from './agent-card-browser-field.js'

type ConnectorPlacement = {
  authConfig: unknown
  authMethod: string
  instance: NonNullable<Awaited<ReturnType<typeof getInstance>>>
  key: string
  shared: boolean | undefined
  value: string
}

type VaultPlacement = {
  description: string | undefined
  key: string
  name: string
  provider: string | undefined
  redactMessageId: string | undefined
  scopeId: string
  scopeType: 'personal' | 'team' | 'project' | 'organization'
  /** Held only to scrub this exact string from the message it leaked into. */
  value: string
  written: VaultSecretWrite
}

type DashboardSourcePlacement = {
  actor: NonNullable<Awaited<ReturnType<typeof resolveDashboardActor>>>
  headerName: string | undefined
  key: string
  mode: 'bearer' | 'header'
  sourceId: string
  value: string
  teamId: string
}


export type AgentCardSecretPlacements = {
  browserbaseConnection: PreparedBrowserbaseCardConnection[]
  /** Passwords for a page, sealed for the worker's fill (`agent-card-browser-field.ts`). */
  browserField: BrowserFieldPlacement[]
  connector: ConnectorPlacement[]
  dashboardSource: DashboardSourcePlacement[]
  mcpAccess: Awaited<ReturnType<typeof resolveMcpUserAccess>> | null
  vault: VaultPlacement[]
}

export type { BrowserbaseCardSecretDeps } from './browserbase-card-connection.js'

/**
 * Drop vault material written while resolving a press that then failed to
 * commit. Callers run this on any error after resolution; without it a
 * rolled-back press would leave an unreachable value in the vault.
 */
export const rollbackAgentCardSecretPlacements = async (
  placements: AgentCardSecretPlacements,
): Promise<void> => {
  for (const placement of placements.vault) await placement.written.rollback()
}

export class AgentCardSecretPlacementError extends Error {
  constructor(
    readonly httpStatus: 403 | 409 | 502 | 503,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'AgentCardSecretPlacementError'
  }
}

/**
 * Resolve every destination while the card is still open. A refusal happens
 * before its conditional claim, so a person can correct access or reconnect a
 * source without losing the form they just completed.
 */
export const resolveAgentCardSecretPlacements = async (
  prisma: PrismaClient,
  input: {
    browserCloud: BrowserbaseCardSecretDeps
    isOrganizationAdmin: boolean
    organizationId: string
    secrets: Record<string, string>
    spec: AgentCardSpec
    /** The presser's selected team: a team or project destination must be in it. */
    teamId: string
    userId: string
  },
): Promise<AgentCardSecretPlacements> => {
  const browserbaseConnection: PreparedBrowserbaseCardConnection[] = []
  const browserField: BrowserFieldPlacement[] = []
  let mcpAccess: Awaited<ReturnType<typeof resolveMcpUserAccess>> | null = null
  const connector: ConnectorPlacement[] = []
  const dashboardSource: DashboardSourcePlacement[] = []
  const vault: VaultPlacement[] = []
  try {

    for (const block of input.spec.blocks) {
      if (block.type !== 'secret') continue
      const value = input.secrets[block.key]
      if (value === undefined) continue

      if (block.destination.kind === 'vault_secret') {
        const destination = block.destination
        const scope = await canManageSecretScope({
          actorId: input.userId,
          isOrganizationAdmin: input.isOrganizationAdmin,
          organizationId: input.organizationId,
          prisma,
          ...(destination.scopeId === undefined ? {} : { scopeId: destination.scopeId }),
          scopeType: destination.scopeType,
          teamId: input.teamId,
        })
        if (!scope.allowed) {
          throw new AgentCardSecretPlacementError(
            403,
            'SECRET_SCOPE_DENIED',
            'You cannot manage secrets in this scope.',
          )
        }
        // The same refusal `POST /api/secrets` makes. A card is the other door
        // to one vault seam, so a lock a level above has to close both — an
        // agent asking for a personal STRIPE_API_KEY the organisation has
        // pinned would otherwise write a row the resolver never consults.
        const lock = await findLockAboveScope({
          actorId: input.userId,
          name: destination.name,
          organizationId: input.organizationId,
          prisma,
          scopeType: destination.scopeType,
        })
        if (lock) {
          throw new AgentCardSecretPlacementError(
            409,
            'SECRET_LOCKED_ABOVE',
            `"${destination.name}" is locked at the ${lock.scopeType} level and cannot be `
            + 'overridden here.',
          )
        }
        const namespace: InfisicalSecretNamespace = {
          organizationId: input.organizationId,
          scopeId: scope.scopeId,
          scopeType: destination.scopeType,
        }
        // The vault write cannot join the press transaction, so it happens here
        // and `rollbackAgentCardSecretPlacements` undoes it if the press loses
        // its claim. Resolving before the claim also means an instance with no
        // vault configured refuses while the card is still answerable.
        try {
          vault.push({
            description: destination.description,
            key: block.key,
            name: destination.name,
            provider: destination.provider,
            redactMessageId: destination.redactMessageId,
            scopeId: scope.scopeId,
            scopeType: destination.scopeType,
            value,
            written: await putSecretInVault({
              ...(destination.description === undefined
                ? {}
                : { description: destination.description }),
              namespace,
              value,
            }),
          })
        } catch (error) {
          if (error instanceof InfisicalVaultError) {
            throw new AgentCardSecretPlacementError(
              error.code === 'NOT_CONFIGURED' ? 503 : 502,
              error.code === 'NOT_CONFIGURED' ? 'SECRETS_NOT_CONFIGURED' : 'VAULT_UNAVAILABLE',
              error.message,
            )
          }
          throw error
        }
        continue
      }

      if (block.destination.kind === 'dashboard_source_credential') {
        const actor = await resolveDashboardActor(prisma, {
          organizationId: input.organizationId,
          userId: input.userId,
        })
        if (!actor) {
          throw new AgentCardSecretPlacementError(
            403,
            'CARD_SECRET_REFUSED',
            'Your membership is no longer active in this organisation.',
          )
        }
        actor.role = input.isOrganizationAdmin ? 'admin' : 'member'
        const source = await prisma.dashboardDataSource.findFirst({
          select: { id: true },
          where: {
            archivedAt: null,
            id: block.destination.sourceId,
            teamId: input.teamId,
            organizationId: input.organizationId,
          },
        })
        if (!source) {
          throw new AgentCardSecretPlacementError(
            409,
            'CARD_SECRET_REFUSED',
            'That dashboard source no longer exists.',
          )
        }
        dashboardSource.push({
          actor,
          headerName: block.destination.headerName,
          key: block.key,
          mode: block.destination.mode,
          sourceId: source.id,
          teamId: input.teamId,
          value,
        })
        continue
      }

      if (block.destination.kind === 'browserbase_connection') {
        try {
          browserbaseConnection.push(await prepareBrowserbaseCardConnection(prisma, {
            browserCloud: input.browserCloud,
            destination: block.destination,
            isOrganizationAdmin: input.isOrganizationAdmin,
            key: block.key,
            organizationId: input.organizationId,
            teamId: input.teamId,
            userId: input.userId,
            value,
          }))
        } catch (error) {
          if (error instanceof BrowserbaseCardConnectionError) {
            throw new AgentCardSecretPlacementError(error.httpStatus, error.code, error.message)
          }
          throw error
        }
        continue
      }

      // Before the connector fall-through, which would read any other kind as
      // an instance id.
      if (block.destination.kind === 'browser_field') {
        try {
          browserField.push(await resolveBrowserFieldPlacement(prisma, {
            destination: block.destination,
            key: block.key,
            organizationId: input.organizationId,
            value,
          }))
        } catch (error) {
          if (error instanceof BrowserFieldPlacementError) {
            throw new AgentCardSecretPlacementError(error.httpStatus, error.code, error.message)
          }
          throw error
        }
        continue
      }

      const instance = await getInstance(
        prisma,
        input.organizationId,
        block.destination.instanceId,
      )
      if (!instance) {
        throw new AgentCardSecretPlacementError(
          409,
          'CARD_SECRET_REFUSED',
          'That connector no longer exists.',
        )
      }
      if (await isManagedIntegrationInstance(prisma, input.organizationId, instance.id)) {
        throw new AgentCardSecretPlacementError(
          409,
          'INTEGRATION_MANAGED_CREDENTIAL',
          'This first-party connector manages its own credentials.',
        )
      }
      const access = await resolveMcpUserAccess(prisma, input.organizationId, input.userId, input.teamId)
      access.role = input.isOrganizationAdmin ? 'admin' : 'member'
      mcpAccess = access
      const manageable = canManageInstanceScope(
        access,
        input.userId,
        instance.scopeType,
        instance.scopeId,
      )
      if (!manageable) {
        const visible = await listInstancesVisibleToUser(prisma, input.organizationId, input.userId, access)
        if (!visible.some((row) => row.id === instance.id)) {
          throw new AgentCardSecretPlacementError(
            403,
            'CARD_SECRET_REFUSED',
            'You do not have access to that connector.',
          )
        }
      }
      const catalogEntry = await getCatalogEntry(prisma, input.organizationId, instance.catalogEntryId)
      if (!catalogEntry) {
        throw new AgentCardSecretPlacementError(
          409,
          'CARD_SECRET_REFUSED',
          'That connector is not set up.',
        )
      }
      connector.push({
        authConfig: catalogEntry.authConfig,
        authMethod: catalogEntry.authMethod,
        instance,
        key: block.key,
        shared: block.destination.shared,
        value,
      })
    }

    return { browserbaseConnection, browserField, connector, dashboardSource, mcpAccess, vault }
  } catch (error) {
    // A card may carry several secret blocks, and a vault write already
    // happened for every one resolved before the refusal. Without this, a
    // second block denied for scope would strand the first value in Infisical.
    for (const placement of vault) await placement.written.rollback()
    throw error
  }
}

