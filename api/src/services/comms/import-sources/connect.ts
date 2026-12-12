import type { PrismaClient } from '@prisma/client'
import type { SecretResolver } from '@nessie/mcp-manage'
import { CommsImportSourceChoicesSchema, CommsImportSourceSessionSchema, CommsImportSourceStartSchema,
  type AuthorizedActionContext, type CommsImportSourceProvider } from '@nessie/schemas'

import { PublicOriginConfigError } from '../../../lib/public-origin.js'
import { generateOAuthStateToken } from '../../../routes/comms/oauth-config.js'
import { CustomerImportError } from '../customer-import/errors.js'
import type { ImportSourceFetch } from './http.js'
import { linkedinAuthorizeUrl } from './linkedin.js'
import { listMailchimpAudiences, mailchimpAuthorizeUrl } from './mailchimp.js'
import { importSourceAccount, importSourceSessionView, loadOwnImportSourceSession,
  openImportSourceSession, startImportSourceSession } from './sessions.js'

/** The app this instance registered with each service; absent, the source is not offered. */
export type ImportSourceApps = Record<CommsImportSourceProvider, { clientId: string; clientSecret: string } | null>

export const readImportSourceApps = (env: NodeJS.ProcessEnv): ImportSourceApps => {
  const app = (id: string | undefined, secret: string | undefined) =>
    id?.trim() && secret?.trim() ? { clientId: id.trim(), clientSecret: secret.trim() } : null
  return {
    mailchimp: app(env.NESSIE_MAILCHIMP_CLIENT_ID, env.NESSIE_MAILCHIMP_CLIENT_SECRET),
    linkedin: app(env.NESSIE_LINKEDIN_CLIENT_ID, env.NESSIE_LINKEDIN_CLIENT_SECRET),
  }
}

export const connectImportSource = async (
  prisma: PrismaClient, apps: ImportSourceApps, actor: AuthorizedActionContext, teamId: string,
  provider: CommsImportSourceProvider, publicOrigin: () => string,
) => {
  const registered = apps[provider]
  if (!registered) {
    throw new CustomerImportError(503, 'IMPORT_SOURCE_NOT_CONFIGURED', 'This source is not set up on this server')
  }
  let redirectUri: string
  try {
    redirectUri = `${publicOrigin()}/api/comms/import-sources/${provider}/callback`
  } catch (error) {
    if (!(error instanceof PublicOriginConfigError)) throw error
    throw new CustomerImportError(500, 'PUBLIC_ORIGIN_NOT_CONFIGURED',
      'The server cannot determine its public origin; set NESSIE_API_PUBLIC_URL')
  }
  const stateToken = generateOAuthStateToken()
  const session = await startImportSourceSession(prisma, { actor, teamId, provider, stateToken, redirectUri })
  const authorize = provider === 'mailchimp' ? mailchimpAuthorizeUrl : linkedinAuthorizeUrl
  return CommsImportSourceStartSchema.parse({
    authorizeUrl: authorize({ clientId: registered.clientId, redirectUri, state: stateToken }),
    sessionId: session.id,
  })
}

export const readImportSourceSession = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, id: string,
) => {
  const session = await loadOwnImportSourceSession(prisma, actor, id)
  if (!session) throw new CustomerImportError(404, 'NOT_FOUND', 'Sign-in not found')
  return CommsImportSourceSessionSchema.parse(importSourceSessionView(session))
}

export const readImportSourceAudiences = async (
  { prisma, secretResolver, fetchImpl }: { prisma: PrismaClient; secretResolver: SecretResolver;
    fetchImpl?: ImportSourceFetch | undefined },
  actor: AuthorizedActionContext, teamId: string, id: string,
) => {
  const { session, accessToken } = await openImportSourceSession({ prisma, secretResolver }, actor,
    { sessionId: id, provider: 'mailchimp', teamId })
  const { dataCenter } = importSourceAccount(session)
  if (!dataCenter) {
    throw new CustomerImportError(403, 'IMPORT_REMOTE_UNAUTHORIZED', 'The sign-in has ended. Connect again.')
  }
  return CommsImportSourceChoicesSchema.parse({
    choices: await listMailchimpAudiences({ accessToken, dataCenter, fetchImpl }),
  })
}
