import { createHash } from 'node:crypto'

import { UiLanguageSchema, UserPreferencesSchema, type UserPreferences } from '@nessie/schemas'
import { z } from 'zod'

import type { UoaOrgRequestDeps, UoaOrgRequestSettings } from './uoa-org-request.js'
import type { UoaSubjectAssertionIdentity } from './uoa-delegated-identity.js'
import { safeFetch } from './url-safety.js'

export type VerifiedUoaSessionSuccessor = Readonly<{
  accessToken: string
  refreshToken: string
  refreshTokenExpiresAt: number
  accessTokenExpiresAt: number
  identity: Readonly<UoaSubjectAssertionIdentity>
  profile: Readonly<{ email: string; displayName: string }>
}>
const successors = new WeakSet<object>()
const text = z.string().min(1).max(200)
const claimsSchema = z.object({ sub: text, tv: z.number().int().nonnegative(), domain: text, client_id: text,
  email: z.string().email().max(320), name: text.optional(), preferred_username: text.optional(),
  active: z.object({ orgId: text, teamId: text }).passthrough(),
}).passthrough()
const responseSchema = z.object({ access_token: z.string().min(1).max(65536),
  refresh_token: z.string().min(1).max(32768),
  token_type: z.literal('Bearer'), expires_in: z.number().int().positive().max(86400),
  refresh_token_expires_in: z.number().int().positive().max(366 * 86400),
}).passthrough()
const themes = new Set(['nessie', 'nebula', 'midnight', 'daylight', 'blckwhte', 'forest', 'ocean', 'sunset',
  'rose', 'graphite', 'sandstone', 'contrast'])
const personalPreferences = UserPreferencesSchema.omit({ starred: true }).strict()
const clientHash = (settings: UoaOrgRequestSettings): string => createHash('sha256')
  .update(settings.sourceDomain + settings.clientSecret).digest('hex')

export class UoaRelyingSessionError extends Error {
  constructor(public readonly definitive: boolean) {
    super('The original UnlikeOtherAI session is unavailable.')
    this.name = 'UoaRelyingSessionError'
  }
}

export const assertVerifiedUoaSessionSuccessor = (value: VerifiedUoaSessionSuccessor): void => {
  if (!successors.has(value) || value.accessTokenExpiresAt <= Date.now()) throw new UoaRelyingSessionError(true)
}

const readResponse = async (response: Response): Promise<unknown> => {
  const body = await response.text()
  if (Buffer.byteLength(body) > 131072) throw new UoaRelyingSessionError(false)
  return JSON.parse(body)
}
const pinned = (deps: UoaOrgRequestDeps) => ({ fetchImpl: deps.fetchImpl,
  resolveHost: deps.resolveHost, maxRedirects: 0 })

/** Trust derives only from the confidential pinned issuer response, never a supplied JWT or identity tuple. */
export const renewOriginalUoaSession = async (
  settings: UoaOrgRequestSettings,
  input: { configUrl: string; identity: UoaSubjectAssertionIdentity; refreshToken: string },
  deps: UoaOrgRequestDeps = {},
): Promise<VerifiedUoaSessionSuccessor> => {
  const config = new URL(input.configUrl)
  const theme = config.searchParams.get('theme')
  config.searchParams.delete('theme')
  if (config.toString() !== new URL(settings.configUrl).toString() || (theme !== null && !themes.has(theme))) {
    throw new UoaRelyingSessionError(true)
  }
  const url = new URL(`${settings.authBaseUrl.replace(/\/$/, '')}/auth/token`)
  url.searchParams.set('config_url', input.configUrl)
  let response: Response
  try {
    response = await safeFetch(url, { method: 'POST', headers: {
      Accept: 'application/json', Authorization: `Bearer ${clientHash(settings)}`, 'Content-Type': 'application/json',
    }, body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: input.refreshToken }),
    signal: AbortSignal.timeout(8_000) }, pinned(deps))
  } catch { throw new UoaRelyingSessionError(false) }
  if (!response.ok) throw new UoaRelyingSessionError([400, 401, 403].includes(response.status))
  const payload = responseSchema.parse(await readResponse(response))
  const segments = payload.access_token.split('.')
  if (segments.length !== 3 || !segments.every((part) => /^[A-Za-z0-9_-]+$/.test(part))) {
    throw new UoaRelyingSessionError(true)
  }
  const claims = claimsSchema.parse(JSON.parse(Buffer.from(segments[1]!, 'base64url').toString('utf8')))
  if (claims.domain !== settings.sourceDomain || claims.client_id !== clientHash(settings)
    || claims.sub !== input.identity.subject || claims.tv !== input.identity.tokenVersion
    || claims.active.orgId !== input.identity.organizationId || claims.active.teamId !== input.identity.teamId) {
    throw new UoaRelyingSessionError(true)
  }
  const now = Date.now()
  const successor = Object.freeze({ accessToken: payload.access_token, refreshToken: payload.refresh_token,
    refreshTokenExpiresAt: now + payload.refresh_token_expires_in * 1000,
    accessTokenExpiresAt: now + payload.expires_in * 1000, identity: Object.freeze({ ...input.identity }),
    profile: Object.freeze({ email: claims.email,
      displayName: claims.name ?? claims.preferred_username ?? claims.email }),
  })
  successors.add(successor)
  return successor
}

/** No product IDs can enter UOA's shared ecosystem settings. */
export const parsePersonalPreferencesPatch = (patch: Record<string, unknown>): UserPreferences =>
  personalPreferences.parse(patch)

/** Reads or changes only this issuer-verified user's own global preferences. */
export const readOrUpdateUoaPersonalSettings = async (
  settings: UoaOrgRequestSettings,
  successor: VerifiedUoaSessionSuccessor,
  patch?: UserPreferences,
  deps: UoaOrgRequestDeps = {},
): Promise<UserPreferences> => {
  assertVerifiedUoaSessionSuccessor(successor)
  const url = new URL(`${settings.authBaseUrl.replace(/\/$/, '')}/settings/me/global`)
  url.searchParams.set('domain', settings.sourceDomain)
  const parsedPatch = patch === undefined ? undefined : parsePersonalPreferencesPatch(patch)
  const entries = parsedPatch === undefined ? undefined : { ...parsedPatch,
    ...(parsedPatch.language === undefined ? {} : { language: undefined, locale: parsedPatch.language }),
  }
  const response = await safeFetch(url, { method: entries === undefined ? 'GET' : 'PATCH', headers: {
    Accept: 'application/json', Authorization: `Bearer ${clientHash(settings)}`,
    'X-UOA-Access-Token': successor.accessToken, ...(entries === undefined ? {} : { 'Content-Type': 'application/json' }),
  }, ...(entries === undefined ? {} : { body: JSON.stringify({ settings: entries }) }),
  signal: AbortSignal.timeout(5_000) }, pinned(deps))
  if (!response.ok) throw new UoaRelyingSessionError([401, 403].includes(response.status))
  const payload = z.object({ ok: z.literal(true), namespace: z.literal('global'),
    settings: z.record(z.unknown()),
  }).passthrough().parse(await readResponse(response))
  const global = { ...payload.settings }
  const locale = global.locale
  delete global.starred
  delete global.language
  delete global.locale
  const language = UiLanguageSchema.safeParse(locale)
  const preferences = personalPreferences.strip().parse({ ...global,
    ...(language.success ? { language: language.data } : {}),
  })
  if (parsedPatch && Object.entries(parsedPatch).some(([key, value]) =>
    JSON.stringify(preferences[key as keyof typeof preferences] ?? null) !== JSON.stringify(value))) {
    throw new UoaRelyingSessionError(false)
  }
  return preferences
}
