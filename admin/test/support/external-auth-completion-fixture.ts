import assert from 'node:assert/strict'
import { afterEach, beforeEach } from 'node:test'
import type { AuthSessionState, SessionPayload } from '@nessie/client-core'
import { completeExternalAuthCallback } from '../../src/lib/external-auth-completion.js'
import { beginExternalAuth, clearPendingExternalAuth, readPendingExternalAuth } from '../../src/lib/pkce.js'

beforeEach(() => clearPendingExternalAuth())
const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
  clearPendingExternalAuth()
})

export const seedPending = async (input: {
  addAccount?: boolean
  organizationId?: string
  returnPath?: string
  successPath?: string
  targetTeam?: { organizationId: string; teamId: string }
}): Promise<string> => {
  globalThis.fetch = (async () =>
    Response.json({ data: { authorizeUrl: 'https://idp.example/auth' } })) as typeof fetch
  await beginExternalAuth({
    origin: 'https://app.example',
    providerId: 'uoa',
    redirectUri: 'nessie://auth/callback',
    theme: 'dark',
    ...(input.targetTeam ? { sourceUserId: 'user-a' } : {}),
    ...input,
  })
  const pending = readPendingExternalAuth()
  assert.ok(pending)
  return pending.state
}

export const payload = (): SessionPayload => ({ me: {} as SessionPayload['me'], token: 'token' })
export const envelope = (code: string, state: string | null) => ({
  callback: { code, kind: 'code' as const, state },
  redirectUri: 'nessie://auth/callback',
})

export const complete = (input: {
  callback: ReturnType<typeof envelope>['callback'] | { kind: 'cancelled'; state: string | null }
    | { error: string; kind: 'provider-error'; state: string | null }
  addAccount?: (value: Record<string, unknown>) => Promise<void>
  browserHandoffTarget?: string | null
  sharedEntryTeamDomain?: string | null
  login?: (value: Record<string, unknown>) => Promise<SessionPayload | void>
  recovery?: (value: Record<string, unknown>) => Promise<SessionPayload>
  ready?: () => Promise<AuthSessionState>
}) => completeExternalAuthCallback({
  addAccount: input.addAccount ?? (async () => undefined),
  browserHandoffTarget: input.browserHandoffTarget ?? null,
  ...(input.sharedEntryTeamDomain !== undefined ? { sharedEntryTeamDomain: input.sharedEntryTeamDomain } : {}),
  envelope: { callback: input.callback, redirectUri: 'nessie://auth/callback' },
  login: input.login ?? (async () => undefined),
  recoveryExchange: input.recovery ?? (async () => payload()),
  waitForSessionReady: input.ready ?? (async () => 'authenticated'),
})
