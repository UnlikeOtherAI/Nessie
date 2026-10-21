import type { PrismaClient } from '@prisma/client'
import type { SecretResolver } from '@nessie/mcp-manage'
import type { EncryptionKeyRing } from '@nessie/runtime'
import type { AuthorizedActionContext, CommsImportHubSpotState } from '@nessie/schemas'

import { resolveSyncHubSpotToken } from '../../hubspot-sync/configuration.js'
import { HubSpotSyncError } from '../../hubspot-sync/protocol.js'
import { connected, resolveSyncScope } from '../../hubspot-sync/scope.js'
import { canConfigureTeamCrm } from '../../deepcrm-readiness.js'
import { loadVisibleCustomerAuthority } from '../customer-authority-access.js'
import { CustomerImportError } from '../customer-import/errors.js'
import type { RemoteSourceFor } from '../customer-import/remote.js'
import type { ImportSourceFetch } from './http.js'
import { createHubSpotSource } from './hubspot.js'
import { createLinkedinSource } from './linkedin.js'
import { createMailchimpSource } from './mailchimp.js'
import { closeImportSourceSession, importSourceAccount, openImportSourceSession } from './sessions.js'

export type ImportSourceDeps = {
  prisma: PrismaClient
  encryptionKeyRing: EncryptionKeyRing
  secretResolver: SecretResolver
  /** The transport, replaced by tests with a recorded service. */
  fetchImpl?: ImportSourceFetch
  now?: () => Date
}

/**
 * What this person can do about HubSpot as a source, for the team they are in.
 * A team whose records are HubSpot's has nothing to bring over. Otherwise the
 * source is the team's HubSpot sync connection, and reading a whole portal
 * through it takes the standing that running a sync does: a team owner or
 * admin. An ordinary member is told so rather than shown a control that would
 * refuse them.
 */
export const hubSpotImportState = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, teamId: string,
): Promise<{ state: CommsImportHubSpotState; account: string | null }> => {
  const authority = await loadVisibleCustomerAuthority(prisma, actor, teamId)
  if (authority?.provider === 'hubspot') return { state: 'is_crm', account: authority.providerAccountId }
  const [connection, team] = await Promise.all([
    prisma.hubspotSyncConnection.findUnique({
      where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId } },
      select: { connected: true, portalId: true },
    }),
    prisma.team.findFirst({
      where: { id: teamId, project: { organizationId: actor.tenant.organizationId } },
      select: { externalOrgId: true, externalTeamId: true },
    }),
  ])
  if (!authority || !connection?.connected || !team?.externalOrgId || !team.externalTeamId) {
    return { state: 'not_connected', account: null }
  }
  return canConfigureTeamCrm(actor, team.externalTeamId)
    ? { state: 'ready', account: connection.portalId } : { state: 'forbidden', account: null }
}

/**
 * The team's HubSpot bearer for this request, under exactly the checks a sync
 * run passes: a signed-in person, a live member of the team, an owner or admin
 * of it, a connected portal.
 */
export const hubSpotImportToken = async (
  deps: Pick<ImportSourceDeps, 'prisma' | 'encryptionKeyRing'>, actor: AuthorizedActionContext, teamId: string,
): Promise<string> => {
  try {
    const scope = await resolveSyncScope(deps.prisma, actor, teamId)
    return await resolveSyncHubSpotToken(deps, connected(scope))
  } catch (error) {
    if (!(error instanceof HubSpotSyncError)) throw error
    throw new CustomerImportError(403, 'IMPORT_REMOTE_UNAUTHORIZED', 'HubSpot cannot be read for this team. Check its connection.')
  }
}

/** Every source an import can read from another service, resolved as the person who asks. */
export const createRemoteSourceFor = (deps: ImportSourceDeps): RemoteSourceFor => async (actor, teamId, ref) => {
  if (ref.kind === 'hubspot') {
    return createHubSpotSource({
      accessToken: await hubSpotImportToken(deps, actor, teamId), listId: ref.target, fetchImpl: deps.fetchImpl,
    })
  }
  const { session, accessToken } = await openImportSourceSession(deps, actor,
    { sessionId: ref.sessionId, provider: ref.kind, teamId })
  const close = () => closeImportSourceSession(deps.prisma, session.id)
  if (ref.kind === 'linkedin') return createLinkedinSource({ accessToken, fetchImpl: deps.fetchImpl, close })
  const { dataCenter } = importSourceAccount(session)
  if (!dataCenter || !ref.target) {
    throw new CustomerImportError(403, 'IMPORT_REMOTE_UNAUTHORIZED', 'The sign-in has ended. Connect again.')
  }
  return createMailchimpSource({ accessToken, dataCenter, audienceId: ref.target, fetchImpl: deps.fetchImpl, close })
}
