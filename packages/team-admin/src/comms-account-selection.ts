import type { Prisma, PrismaClient } from '@prisma/client'
import { GoogleCapabilityIdSchema, type GoogleCapabilityId, type MicrosoftCapabilityId } from '@nessie/schemas'
import { microsoftCapabilityIsGranted } from '@nessie/schemas/microsoft-capabilities'
import type { CommunicationsConnector, ConnectorConnectionContext } from '@nessie/comms-connect'

import { CommsCredentialCoordinatorError, loadSelectedCommsCredential } from './comms-credential-coordinator.js'
import { approvedGoogleCapabilities } from './google-registration.js'
import { allowedGmailConnectionIdsForAgent } from './mailbox-agent-access.js'

/**
 * Which of a person's own provider accounts a call uses. Every agent tool, the
 * calls flow and Check access select through here, for Google
 * (docs/standards/google-workspace.md) and Microsoft
 * (docs/standards/microsoft-365.md) alike; the credential itself is decrypted
 * and refreshed by `loadSelectedCommsCredential`.
 */

const toStringArray = (value: Prisma.JsonValue): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []

export type LoadUserGoogleCredentialInput = {
  /** Trusted acting agent when this is an agent tool. Only used for Gmail capabilities. */
  gmailAgentId?: string
  organizationId: string
  /** The team the call is made in: only an account connected in it is used. */
  teamId: string
  userId: string
  /**
   * Every scope the call needs. ALL of them must be granted — `contacts.read`
   * needs two, and a person can grant one and decline the other on Google's
   * consent screen.
   */
  requiredScopes: readonly string[]
  /**
   * The capability being exercised, when the caller has one. Checked against
   * the connection's local blocks: Google cannot partially revoke a grant, so
   * a blocked capability's scope is still live at Google and only this check
   * stops it being used.
   */
  capabilityId?: GoogleCapabilityId
  /**
   * Pin to one account. Without it a user holding two Google accounts that
   * both satisfy the scopes is AMBIGUOUS_ACCOUNT rather than silently the most
   * recently updated one — sending mail from the wrong mailbox is not a
   * recoverable mistake.
   */
  connectionId?: string
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  connector?: CommunicationsConnector
  now?: Date
}

/** One of the caller's Google accounts, for disambiguation and settings. */
export type UserGoogleConnectionSummary = {
  id: string
  externalUserId: string
  status: string
  grantedScopes: string[]
  disabledCapabilities: GoogleCapabilityId[]
}

const toCapabilityIds = (value: Prisma.JsonValue): GoogleCapabilityId[] =>
  toStringArray(value).filter(
    (entry): entry is GoogleCapabilityId =>
      GoogleCapabilityIdSchema.safeParse(entry).success,
  )

/**
 * The caller's own Google accounts, scoped to their organization AND user id —
 * the same pair every credential read uses, so a listing can never widen past
 * what loading one would allow.
 */
export const listUserGoogleConnections = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string },
): Promise<UserGoogleConnectionSummary[]> => {
  const rows = await prisma.commsConnection.findMany({
    where: {
      organizationId: input.organizationId,
      ownerUserId: input.userId,
      teamId: input.teamId,
      provider: 'google',
      status: { not: 'disconnected' },
    },
    orderBy: { updatedAt: 'desc' },
    select: {
      id: true,
      externalUserId: true,
      status: true,
      grantedScopes: true,
      disabledCapabilities: true,
    },
  })
  return rows.map((row) => ({
    id: row.id,
    externalUserId: row.externalUserId,
    status: row.status,
    grantedScopes: toStringArray(row.grantedScopes),
    disabledCapabilities: toCapabilityIds(row.disabledCapabilities),
  }))
}

export type SelectUserGoogleConnectionInput = Pick<
  LoadUserGoogleCredentialInput,
  'gmailAgentId' | 'capabilityId' | 'connectionId' | 'organizationId' | 'requiredScopes' | 'teamId' | 'userId'
>

/**
 * Which one of the caller's accounts on one provider a call would use — the
 * only place that decides it, for Google and Microsoft alike. Reads, never
 * decrypts, refreshes or marks, so Check access asks exactly the question a
 * tool call asks without touching the credential.
 *
 * Fails closed at each step: no connection, a grant that does not carry the
 * capability, a locally blocked capability, or two equally-valid accounts are
 * all typed refusals, never a best guess.
 */
export const selectOwnedCommsConnection = async (
  prisma: Pick<PrismaClient, 'commsConnection'> & Partial<Pick<PrismaClient, 'operationReceipt'>>,
  input: {
    provider: 'google' | 'microsoft'
    gmailAgentId?: string
    organizationId: string
    teamId: string
    userId: string
    connectionId?: string
    /** Whether a connection's provider-granted scopes satisfy the call; all-of. */
    grants: (grantedScopes: string[]) => boolean
    /** The capability being exercised, checked against the connection's local blocks. */
    capabilityId?: string
  },
): Promise<{ id: string }> => {
  const ownedAccount = {
    organizationId: input.organizationId,
    ownerUserId: input.userId,
    teamId: input.teamId,
    provider: input.provider,
    status: { not: 'disconnected' },
    ...(input.connectionId ? { id: input.connectionId } : {}),
  } satisfies Prisma.CommsConnectionWhereInput
  let allowedIds: string[] | null = null
  if (input.gmailAgentId) {
    if (!prisma.operationReceipt) {
      throw new Error('operationReceipt delegate is required for agent mailbox access selection')
    }
    allowedIds = await allowedGmailConnectionIdsForAgent(prisma as PrismaClient, {
      agentId: input.gmailAgentId,
      ownerUserId: input.userId,
    })
  }
  const connections = allowedIds && (allowedIds.length === 0 || (input.connectionId && !allowedIds.includes(input.connectionId)))
    ? []
    : await prisma.commsConnection.findMany({
      where: {
        ...ownedAccount,
        ...(allowedIds && !input.connectionId ? { id: { in: allowedIds } } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        status: true,
        grantedScopes: true,
        disabledCapabilities: true,
      },
    })
  if (connections.length === 0) {
    const needsAgentGrant = input.gmailAgentId && await prisma.commsConnection.findFirst({
      where: ownedAccount, select: { id: true },
    })
    throw new CommsCredentialCoordinatorError(needsAgentGrant ? 'MAILBOX_AGENT_NOT_ALLOWED' : 'CONNECTION_NOT_FOUND')
  }

  const scoped = connections.filter((connection) => input.grants(toStringArray(connection.grantedScopes)))

  // A blocked capability is reported distinctly from a missing scope: the
  // remedy is different (unblock here vs. grant at the provider), and telling
  // someone to re-consent for a scope they already granted is a dead end.
  const blocked = input.capabilityId
  const allowed = blocked
    ? scoped.filter((connection) => !toStringArray(connection.disabledCapabilities).includes(blocked))
    : scoped
  if (blocked && scoped.length > 0 && allowed.length === 0) {
    throw new CommsCredentialCoordinatorError('CAPABILITY_BLOCKED')
  }

  const active = allowed.filter((connection) => connection.status === 'active')
  if (active.length > 1) {
    throw new CommsCredentialCoordinatorError('AMBIGUOUS_ACCOUNT')
  }
  const selected = active[0]
  if (!selected) {
    if (allowed.some((connection) => connection.status === 'needs_reauthorization')) {
      throw new CommsCredentialCoordinatorError('NEEDS_REAUTHORIZATION')
    }
    throw new CommsCredentialCoordinatorError('SCOPE_MISSING')
  }
  return { id: selected.id }
}

/** Google's selection: every required scope present, exactly as Google returned it. */
export const selectUserGoogleConnection = async (
  prisma: Pick<PrismaClient, 'commsConnection'> & Partial<Pick<PrismaClient, 'operationReceipt'>>,
  input: SelectUserGoogleConnectionInput,
): Promise<{ id: string }> => {
  // Before any account is read: a capability the operator has not approved
  // for the Google sign-in is no one's to use, whatever a token holds.
  if (input.capabilityId && !approvedGoogleCapabilities().has(input.capabilityId)) {
    throw new CommsCredentialCoordinatorError('CAPABILITY_NOT_APPROVED')
  }
  return selectOwnedCommsConnection(prisma, {
    provider: 'google',
    ...(input.gmailAgentId && input.capabilityId?.startsWith('gmail.') ? { gmailAgentId: input.gmailAgentId } : {}),
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.userId,
    ...(input.connectionId ? { connectionId: input.connectionId } : {}),
    ...(input.capabilityId ? { capabilityId: input.capabilityId } : {}),
    grants: (grantedScopes) => {
      const granted = new Set(grantedScopes)
      return input.requiredScopes.every((scope) => granted.has(scope))
    },
  })
}

/**
 * Load the one active Google account satisfying every required scope, decrypt
 * only that selected row, and refresh an expired token without a lock held
 * across the provider call. The selection is `selectUserGoogleConnection`'s.
 */
export const loadUserGoogleCommsCredential = async (
  prisma: PrismaClient,
  input: LoadUserGoogleCredentialInput,
): Promise<ConnectorConnectionContext> => {
  const selected = await selectUserGoogleConnection(prisma, input)
  const credential = await loadSelectedCommsCredential(prisma, {
    connectionId: selected.id,
    provider: 'google',
    encryptionSecret: input.encryptionSecret,
    ...(input.connector ? { connector: input.connector } : {}),
    ...(input.now ? { now: input.now } : {}),
  })
  if (input.gmailAgentId && input.capabilityId?.startsWith('gmail.')) {
    // Refresh can wait on the provider while the owner revokes this grant.
    await selectUserGoogleConnection(prisma, { ...input, connectionId: selected.id })
  }
  return credential
}


export type SelectUserMicrosoftConnectionInput = {
  organizationId: string
  /** The team the call is made in: only an account connected in it is used. */
  teamId: string
  userId: string
  /**
   * The capability the call exercises. Its Graph permissions must all be in
   * what Microsoft granted, and it must not be switched off on the connection:
   * Microsoft cannot revoke one permission of a grant, so only this check
   * stops a blocked one being used.
   */
  capabilityId: MicrosoftCapabilityId
  /** Pin to one account; two that both qualify are AMBIGUOUS_ACCOUNT. */
  connectionId?: string
}

/** Microsoft's selection: the capability granted, read from the token response's scopes. */
export const selectUserMicrosoftConnection = async (
  prisma: PrismaClient,
  input: SelectUserMicrosoftConnectionInput,
): Promise<{ id: string }> => selectOwnedCommsConnection(prisma, {
  provider: 'microsoft',
  organizationId: input.organizationId,
  teamId: input.teamId,
  userId: input.userId,
  capabilityId: input.capabilityId,
  ...(input.connectionId ? { connectionId: input.connectionId } : {}),
  grants: (grantedScopes) => microsoftCapabilityIsGranted(input.capabilityId, grantedScopes),
})

/** The one Microsoft account a call may use, decrypted and fresh. */
export const loadUserMicrosoftCommsCredential = async (
  prisma: PrismaClient,
  input: SelectUserMicrosoftConnectionInput & {
    encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
    connector?: CommunicationsConnector
    now?: Date
  },
): Promise<ConnectorConnectionContext> => {
  const selected = await selectUserMicrosoftConnection(prisma, input)
  return loadSelectedCommsCredential(prisma, {
    connectionId: selected.id,
    provider: 'microsoft',
    encryptionSecret: input.encryptionSecret,
    ...(input.connector ? { connector: input.connector } : {}),
    ...(input.now ? { now: input.now } : {}),
  })
}
