import crypto from 'node:crypto'
import { z } from 'zod'
import {
  createUoaSubjectAssertion, loadUoaDelegatedIdentitySettings, requestUoaOrganization,
  UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError,
  type UoaOrgRequestDeps,
} from '@nessie/runtime'
import { KelpieError } from '@nessie/runtime/kelpie'
import type { UoaSessionIdentity } from '@nessie/schemas'

const GrantSchema = z.object({
  access_token: z.string().min(1).max(16_384), token_type: z.literal('Bearer'),
  expires_in: z.number().int().positive().max(120), sub: z.string().min(1).max(256), issuer: z.string().url(),
}).strict()

export type KelpieHostSession = {
  issuer: string
  subject: string
  session: string
  accessToken: string
  expiresAt: number
  resource: string
}

/** Derive browser authority from the current session; no identity or refresh credential is copied. */
export const createKelpieHostSession = async (
  identity: UoaSessionIdentity | undefined,
  deps: UoaOrgRequestDeps = {},
  env: NodeJS.ProcessEnv = process.env,
): Promise<KelpieHostSession> => {
  const settings = loadUoaDelegatedIdentitySettings(env)
  const resource = env.KELPIE_CONNECT_RESOURCE?.trim()
  if (!settings || !resource) throw new KelpieError('KELPIE_DISABLED', 503, 'Kelpie connectivity is not configured.')
  const url = new URL(resource)
  if (url.protocol !== 'https:' || url.host !== settings.sourceDomain || url.pathname !== '/api/kelpie/connect'
    || url.search || url.hash || url.username || url.password) {
    throw new KelpieError('KELPIE_DISABLED', 503, 'Kelpie connectivity is not configured.')
  }
  if (!identity || identity.tokenVersion === null || !identity.assuranceCredentialId) {
    throw new KelpieError('KELPIE_HOST_SESSION_REQUIRED', 401, 'Sign in to Nessie to use the browser.')
  }
  const now = deps.now ?? Date.now
  const requestedAt = now()
  try {
    const subjectAssertion = await createUoaSubjectAssertion({ ...settings, assuranceResolver: deps.assuranceResolver },
      { organizationId: identity.organizationId, teamId: identity.teamId, subject: identity.subject,
        tokenVersion: identity.tokenVersion, assuranceCredentialId: identity.assuranceCredentialId },
      `${settings.authBaseUrl}/org`)
    const value = GrantSchema.parse(await requestUoaOrganization(settings, '/org/me/kelpie/session',
      { method: 'POST', body: {} }, { ...deps, subjectAssertion }))
    const expiresAt = requestedAt + value.expires_in * 1000
    if (value.sub !== identity.subject || value.issuer !== settings.authBaseUrl || expiresAt <= now()) {
      throw new Error('Invalid host grant binding')
    }
    return { issuer: value.issuer, subject: value.sub,
      session: crypto.createHash('sha256').update(JSON.stringify([
        value.issuer, identity.subject, identity.tokenVersion, identity.assuranceCredentialId,
      ])).digest('hex'), accessToken: value.access_token, expiresAt, resource }
  } catch (error) {
    if (error instanceof UoaOrgRequestRejectedError && [401, 403].includes(error.statusCode)) {
      throw new KelpieError('KELPIE_HOST_SESSION_REQUIRED', error.statusCode, 'Sign in to Nessie to use the browser.')
    }
    if (error instanceof UoaOrgRequestUnavailableError) {
      throw new KelpieError('KELPIE_HOST_UNAVAILABLE', 503, 'The browser connection is temporarily unavailable.')
    }
    throw new KelpieError('KELPIE_HOST_UNAVAILABLE', 503, 'The browser connection is temporarily unavailable.')
  }
}
