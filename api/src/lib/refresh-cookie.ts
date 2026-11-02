import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { NessieConfig } from '@nessie/config'
import { ACCOUNT_SLOT_HEADER, AccountSlotSchema } from '@nessie/schemas'

import { sendApiError } from './api.js'

export const REFRESH_COOKIE_NAME = 'nessie_refresh'

/*
 * Which of this browser's signed-in accounts a cookie-bearing auth request is
 * about (docs/deployment-modes-and-auth-spec/multiple-accounts.md).
 *
 * A browser can hold several sign-ins at once — a personal and a work
 * account — and each keeps its own rotating refresh family in its own cookie.
 * The admin names the one a request refreshes, rescopes, or signs out with the
 * `x-nessie-account-slot` header. Without it the request is about the original
 * `nessie_refresh` cookie, so every client that predates slots, and every
 * session issued before them, keeps working unchanged.
 *
 * A slot is a random name the admin mints for one sign-in and never reuses.
 * That is what makes clearing a slot's cookie safe where clearing
 * `nessie_refresh` is not: no newer login can ever be written under a name
 * that already held a family, so a late clear cannot erase one.
 */
const SLOT_COOKIE_PREFIX = `${REFRESH_COOKIE_NAME}_`

/**
 * Bounds how many presented cookies one request makes the server look up. It
 * sits above the admin's own ceiling (`MAX_SIGNED_IN_ACCOUNTS`) so the ended
 * sign-ins a browser has not yet been told to forget never crowd a live one out.
 */
export const MAX_PRESENTED_REFRESH_COOKIES = 12

/** `null` is the original, slot-less `nessie_refresh` cookie. */
export type RefreshCookieSlot = string | null

export type PresentedRefreshCookie = {
  rawToken: string
  slot: RefreshCookieSlot
}

export class InvalidAccountSlotError extends Error {
  constructor() {
    super('The account slot header is malformed.')
    this.name = 'InvalidAccountSlotError'
  }
}

const isAccountSlot = (value: string): boolean => AccountSlotSchema.safeParse(value).success

/**
 * The slot this request names. A malformed value is refused before any route
 * runs (`registerAccountSlotGuard`); throwing here keeps a harness that skips
 * the guard from ever reading or writing a cookie under a name it did not ask
 * for.
 */
export const readAccountSlot = (request: FastifyRequest): RefreshCookieSlot => {
  const value = request.headers[ACCOUNT_SLOT_HEADER]
  if (value === undefined) return null
  if (typeof value !== 'string' || !isAccountSlot(value)) throw new InvalidAccountSlotError()
  return value
}

export const refreshCookieName = (slot: RefreshCookieSlot): string =>
  slot === null ? REFRESH_COOKIE_NAME : `${SLOT_COOKIE_PREFIX}${slot}`

/**
 * Refuse a malformed slot header up front, before a login has spent its
 * one-time code or a refresh has consumed a token only to fail at Set-Cookie.
 */
export const registerAccountSlotGuard = (app: FastifyInstance): void => {
  app.addHook('onRequest', async (request, reply) => {
    try {
      readAccountSlot(request)
    } catch (error) {
      if (!(error instanceof InvalidAccountSlotError)) throw error
      sendApiError(reply, 400, 'INVALID_ACCOUNT_SLOT', error.message)
      return reply
    }
    return undefined
  })
}

// The refresh cookie is scoped to /api/auth (every mint, refresh, and logout
// route lives there) and never readable by JavaScript. In production the admin
// and API are different subdomains, so the cross-site request needs
// SameSite=None; Secure; locally they share an origin via the Vite proxy, where
// Lax over http is correct.
const cookieOptions = (mode: NessieConfig['mode']) => ({
  httpOnly: true,
  secure: mode !== 'local',
  sameSite: (mode === 'local' ? 'lax' : 'none') as 'lax' | 'none',
  path: '/api/auth',
})

export const setRefreshCookie = (
  reply: FastifyReply,
  rawToken: string,
  config: NessieConfig,
  maxAgeSeconds: number,
  slot: RefreshCookieSlot = readAccountSlot(reply.request),
): void => {
  reply.setCookie(refreshCookieName(slot), rawToken, {
    ...cookieOptions(config.mode),
    maxAge: maxAgeSeconds,
  })
}

export const clearRefreshCookie = (
  reply: FastifyReply, config: NessieConfig, slot: RefreshCookieSlot = readAccountSlot(reply.request),
): void => {
  reply.clearCookie(refreshCookieName(slot), cookieOptions(config.mode))
}

/**
 * Forget one slot's cookie in this browser. Only ever for a named slot whose
 * family has ended: the original cookie is shared by every client that sends
 * no slot, so a late clear of it could erase a newer login's value.
 */
export const clearAccountSlotCookie = (
  reply: FastifyReply,
  mode: NessieConfig['mode'],
  slot: string,
): void => {
  reply.clearCookie(refreshCookieName(slot), cookieOptions(mode))
}

export const readRefreshCookie = (
  request: FastifyRequest, slot: RefreshCookieSlot = readAccountSlot(request),
): string | null => request.cookies?.[refreshCookieName(slot)] ?? null

/**
 * Every sign-in this browser presented: the original cookie first, then each
 * slot in the order the browser sent them, which for cookies sharing one path
 * is the order they were created. Names that are not a valid slot are not
 * ours and are ignored.
 */
export const readPresentedRefreshCookies = (
  request: FastifyRequest,
): PresentedRefreshCookie[] => {
  const cookies = request.cookies ?? {}
  const presented: PresentedRefreshCookie[] = []
  const original = cookies[REFRESH_COOKIE_NAME]
  if (original) presented.push({ rawToken: original, slot: null })
  for (const [name, value] of Object.entries(cookies)) {
    if (!value || !name.startsWith(SLOT_COOKIE_PREFIX)) continue
    const slot = name.slice(SLOT_COOKIE_PREFIX.length)
    if (isAccountSlot(slot)) presented.push({ rawToken: value, slot })
  }
  return presented.slice(0, MAX_PRESENTED_REFRESH_COOKIES)
}
