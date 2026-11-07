/**
 * Credential destinations for an agent-card press.
 *
 * The card route owns the one claim/message transaction. This service owns the
 * two destination-specific authorization mirrors, so adding a new destination
 * cannot turn the route into a chain of unrelated credential workflows.
 */

import type { Prisma, PrismaClient } from '@prisma/client'
import {
  canManageInstanceScope,
  getCatalogEntry,
  getInstance,
  isManagedIntegrationInstance,
  listInstancesVisibleToUser,
  resolveMcpUserAccess,
  storeInstanceSecret,
  type SecretStore,
} from '@nessie/mcp-manage'
import { detectSecrets, maskSecretValue, type AuthorizedActionContext, type AgentCardSpec } from '@nessie/schemas'
import { InfisicalVaultError, type InfisicalSecretNamespace } from './infisical-vault.js'
import {
  admitSecretCreation,
  assertSameSecretCreationScope,
  lockSecretCreation,
  SecretVaultAdmissionError,
  putSecretInVault,
  type VaultSecretWrite,
} from './secret-vault-write.js'
import {
  BrowserbaseCardConnectionError,
  type BrowserbaseCardSecretDeps,
  type PreparedBrowserbaseCardConnection,
  persistPreparedBrowserbaseCardConnection,
  prepareBrowserbaseCardConnection,
} from './browserbase-card-connection.js'
import {
  DashboardServiceError, type CredentialStore,
} from '@nessie/dashboard'
import { prepareDashboardCardCredential, storeDashboardCardCredential,
  type DashboardSourcePlacement } from './dashboard-card-credential.js'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  BrowserFieldPlacementError,
  resolveBrowserFieldPlacement,
  storeBrowserFieldSecrets,
  type BrowserFieldPlacement,
} from './agent-card-browser-field.js'
import { SecretVaultAuthorityError,
  type SecretVaultAuthority } from './secret-vault-authority/context.js'
import { prepareVaultCardAuthority, consumeVaultCardAuthority } from './secret-vault-authority/card-authority.js'
import type { UoaRosterDeps } from '@nessie/team-admin'

type ConnectorPlacement = {
  authConfig: unknown
  authMethod: string
  instance: NonNullable<Awaited<ReturnType<typeof getInstance>>>
  key: string
  shared: boolean | undefined
  value: string
}

type VaultPlacement = {
  authority: SecretVaultAuthority
  ownerUoaSubject: string | null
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

/** Mirrors the `{12,}` floor the scanner's assignment grammar already uses. */
const MIN_REDACTABLE_SECRET_LENGTH = 12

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
    sourceActor?: AuthorizedActionContext
    vaultAuthorityDeps?: UoaRosterDeps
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
  let vaultAuthority: SecretVaultAuthority | undefined
  try {

    for (const block of input.spec.blocks) {
      if (block.type !== 'secret') continue
      const value = input.secrets[block.key]
      if (value === undefined) continue

      if (block.destination.kind === 'vault_secret') {
        const destination = block.destination
        vaultAuthority ??= await prepareVaultCardAuthority(prisma, input)
        const scope = await admitSecretCreation({ authority: vaultAuthority, prisma,
          name: destination.name, scopeType: destination.scopeType,
          ...(destination.scopeId === undefined ? {} : { scopeId: destination.scopeId }) })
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
            authority: vaultAuthority,
            ownerUoaSubject: scope.ownerUoaSubject,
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
        const placement = await prepareDashboardCardCredential(prisma, {
          organizationId: input.organizationId, teamId: input.teamId, userId: input.userId,
          sourceActor: input.sourceActor, sourceId: block.destination.sourceId,
          key: block.key, value, mode: block.destination.mode, headerName: block.destination.headerName,
        })
        if (!placement) throw new AgentCardSecretPlacementError(403, 'CARD_SECRET_REFUSED',
          'That source is no longer available in your selected team.')
        dashboardSource.push(placement)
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
      const access = await resolveMcpUserAccess(prisma, input.organizationId, input.userId,
        input.teamId, undefined, input.sourceActor)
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

    if (vault.length) {
      const finalAuthority = await prepareVaultCardAuthority(prisma, input)
      for (const placement of vault) {
        const scope = await admitSecretCreation({ authority: finalAuthority, prisma, name: placement.name,
          scopeId: placement.scopeId, scopeType: placement.scopeType })
        assertSameSecretCreationScope(placement, scope)
        placement.authority = finalAuthority
      }
    }
    return { browserbaseConnection, browserField, connector, dashboardSource, mcpAccess, vault }
  } catch (error) {
    // A card may carry several secret blocks, and a vault write already
    // happened for every one resolved before the refusal. Without this, a
    // second block denied for scope would strand the first value in Infisical.
    for (const placement of vault) await placement.written.rollback()
    if (error instanceof SecretVaultAuthorityError) throw new AgentCardSecretPlacementError(error.status,
      error.status === 503 ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'UOA_ACCESS_REVOKED', error.message)
    if (error instanceof SecretVaultAdmissionError) throw new AgentCardSecretPlacementError(
      error.status, error.code, error.message)
    throw error
  }
}

/** Store validated secrets inside the press transaction, then return safe facts only. */
export const storeAgentCardSecrets = async (
  tx: Prisma.TransactionClient,
  input: {
    browserCloud: Pick<BrowserbaseCardSecretDeps, 'storeSecret'>
    /** The card pressed: a page password's entry belongs to it and its agent. */
    card: { agentId: string; id: string }
    dashboardCredentials: CredentialStore
    /** The deployment ring a page password is sealed under. */
    encryptionKeyRing: EncryptionKeyRingInput
    mcpSecretStore: SecretStore
    sourceActor?: AuthorizedActionContext
    organizationId: string
    placements: AgentCardSecretPlacements
    threadId: string
    userId: string
  },
): Promise<Record<string, unknown>> => {
  const outcomes: Record<string, unknown> = {}

  Object.assign(outcomes, await storeBrowserFieldSecrets(tx, {
    card: input.card,
    encryptionKeyRing: input.encryptionKeyRing,
    organizationId: input.organizationId,
    placements: input.placements.browserField,
    userId: input.userId,
  }))

  for (const placement of input.placements.browserbaseConnection) {
    // Persist only after the card's conditional claim has won.
    await persistPreparedBrowserbaseCardConnection(tx, input.browserCloud, placement)
    outcomes[placement.key] = {
      kind: 'browserbase_connection',
      scope: placement.scope,
    }
  }

  for (const placement of input.placements.vault) {
    try {
      await consumeVaultCardAuthority(tx, placement.authority, input)
      await lockSecretCreation(tx, placement.authority, placement.name)
      const scope = await admitSecretCreation({ authority: placement.authority, prisma: tx, name: placement.name,
        scopeId: placement.scopeId, scopeType: placement.scopeType })
      assertSameSecretCreationScope(placement, scope)
    } catch (error) {
      if (error instanceof SecretVaultAuthorityError) throw new AgentCardSecretPlacementError(
        error.status, 'UOA_ACCESS_REVOKED', error.message)
      if (error instanceof SecretVaultAdmissionError) throw new AgentCardSecretPlacementError(
        error.status, error.code, error.message)
      throw error
    }
    const secret = await tx.secret.create({
      data: {
        createdById: input.userId,
        ...(placement.description === undefined ? {} : { description: placement.description }),
        name: placement.name,
        organizationId: input.organizationId,
        ...(placement.provider === undefined ? {} : { provider: placement.provider }),
        reference: placement.written.reference,
        scopeId: placement.scopeId,
        scopeType: placement.scopeType,
        ownerUoaSubject: placement.ownerUoaSubject,
        vaultReference: placement.written.vaultReference,
      },
      select: { id: true, reference: true },
    })
    // Take the credential back out of the conversation it leaked into. The
    // message is bounded to this card's own thread, and the replacement is
    // computed here — the exact value the person typed, masked to its
    // structural prefix, plus a scanner pass for anything alongside it. An
    // agent chooses the target, never the text.
    //
    // The length floor is what stops this being a defacement tool: the rewrite
    // replaces every occurrence of the submitted value, so a card naming
    // somebody else's message plus a presser who types a common word would
    // otherwise scribble over that message. Nothing shorter than the shortest
    // credential the scanner will match is worth scrubbing.
    let redactedMessageId: string | null = null
    if (placement.redactMessageId && placement.value.length >= MIN_REDACTABLE_SECRET_LENGTH) {
      const message = await tx.message.findFirst({
        select: { content: true, id: true },
        where: { id: placement.redactMessageId, threadId: input.threadId },
      })
      if (message?.content?.includes(placement.value)) {
        // Only the credential's own spans are rewritten. Running the scanner
        // across the whole message would let one press mangle unrelated text in
        // somebody else's message on a single false positive.
        const recognised = detectSecrets(placement.value)[0]
        const mask = recognised
          // A recognised credential keeps `sk_live_`, which is what makes the
          // replacement legible as "a Stripe key was here".
          ? maskSecretValue(placement.value, recognised.type)
          : maskSecretValue(placement.value, 'high_entropy_token', { revealPrefix: false })
        await tx.message.update({
          // `editedAt` is what tells every later render that this text is not
          // what its author wrote. A silent rewrite would be worse than the
          // leak it fixes.
          data: {
            content: message.content.split(placement.value).join(mask),
            editedAt: new Date(),
          },
          where: { id: message.id },
        })
        redactedMessageId = message.id
      }
    }

    // Safe facts only: a name and a reference the person can already see on
    // the Secrets screen. Never the value, and never the vault path.
    outcomes[placement.key] = {
      kind: 'vault_secret',
      name: placement.name,
      ...(redactedMessageId ? { redactedMessageId } : {}),
      reference: secret.reference,
      scopeType: placement.scopeType,
    }
  }

  for (const placement of input.placements.connector) {
    await tx.$queryRaw`SELECT id FROM mcp_server_instances WHERE id = ${placement.instance.id}::uuid FOR UPDATE`
    const current = await tx.mcpServerInstance.findFirst({ where: { id: placement.instance.id,
      organizationId: input.organizationId } })
    if (!current || current.scopeType !== placement.instance.scopeType || current.scopeId !== placement.instance.scopeId
      || current.catalogEntryId !== placement.instance.catalogEntryId) {
      throw new AgentCardSecretPlacementError(409, 'CARD_SECRET_REFUSED', 'That connector changed. Try again.')
    }
    const catalog = await tx.mcpCatalogEntry.findFirst({ where: { id: current.catalogEntryId,
      OR: [{ organizationId: null }, { organizationId: input.organizationId }] } })
    if (!catalog || catalog.authMethod !== placement.authMethod
      || JSON.stringify(catalog.authConfig) !== JSON.stringify(placement.authConfig)) {
      throw new AgentCardSecretPlacementError(409, 'CARD_SECRET_REFUSED', 'That connector changed. Try again.')
    }
    const actor = input.sourceActor
    const access = await resolveMcpUserAccess(tx as unknown as PrismaClient, input.organizationId, input.userId,
      actor?.tenant.teamId ?? actor?.actionContext.teamId, undefined, actor)
    const secretStore = input.mcpSecretStore.putInTransaction ? {
      put: (value: Parameters<SecretStore['put']>[0]) => input.mcpSecretStore.putInTransaction!(tx, value),
    } : input.mcpSecretStore
    const stored = await storeInstanceSecret(tx, secretStore, {
      access,
      authConfig: placement.authConfig,
      authMethod: placement.authMethod,
      instance: placement.instance,
      secret: placement.value,
      ...(placement.shared === undefined ? {} : { shared: placement.shared }),
      userId: input.userId,
    })
    outcomes[placement.key] = {
      instanceId: placement.instance.id,
      kind: 'connector_credential',
      placement: stored.placement,
    }
  }

  for (const placement of input.placements.dashboardSource) {
    try { await storeDashboardCardCredential(tx, placement, input.dashboardCredentials) } catch (error) {
      if (error instanceof DashboardServiceError) throw new AgentCardSecretPlacementError(
        error.httpStatus === 403 ? 403 : 409, error.code, error.message)
      throw error
    }
    outcomes[placement.key] = {
      kind: 'dashboard_source_credential',
      sourceId: placement.sourceId,
    }
  }

  return outcomes
}
