import type { PrismaClient } from '@prisma/client'
import type { SecretResolver } from '@nessie/mcp-manage'
import type { EncryptionKeyRing } from '@nessie/runtime'
import type { AuthorizedActionContext, CommsImportHubSpotState } from '@nessie/schemas'

import { CustomerImportError } from '../customer-import/errors.js'
import type { RemoteSourceFor } from '../customer-import/remote.js'
import type { ImportSourceFetch } from './http.js'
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

/** HubSpot data movement is owned by agents through their connector. */
export const hubSpotImportState = async (
  _prisma: PrismaClient, _actor: AuthorizedActionContext, _teamId: string,
): Promise<{ state: CommsImportHubSpotState; account: string | null }> => ({ state: 'not_connected', account: null })

export const hubSpotImportToken = async (
  _deps: Pick<ImportSourceDeps, 'prisma' | 'encryptionKeyRing'>, _actor: AuthorizedActionContext, _teamId: string,
): Promise<string> => {
  throw new CustomerImportError(410, 'HUBSPOT_AGENT_CONNECTOR_ONLY', 'Use the HubSpot agent connector to transfer records.')
}

/** Every source an import can read from another service, resolved as the person who asks. */
export const createRemoteSourceFor = (deps: ImportSourceDeps): RemoteSourceFor => async (actor, teamId, ref) => {
  if (ref.kind === 'hubspot') {
    throw new CustomerImportError(410, 'HUBSPOT_AGENT_CONNECTOR_ONLY', 'Use the HubSpot agent connector to transfer records.')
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
