import type { FastifyInstance } from 'fastify'
import { SignedInAccountsResponseSchema } from '@nessie/schemas'

import { createApiResponse, sendApiError } from '../lib/api.js'
import {
  clearAccountSlotCookie,
  readPresentedRefreshCookies,
} from '../lib/refresh-cookie.js'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import { appOfRequest } from '../lib/app-interface.js'
import { readSignedInAccounts } from '../services/signed-in-accounts.js'
import type { UoaDirectoryRefreshDeps } from '../services/uoa-directory-refresh.js'
import type { RouteDeps } from './types.js'

export const SIGNED_IN_ACCOUNTS_PATH = '/api/auth/accounts'

type AccountsRouteDeps = Pick<
  RouteDeps,
  'allowedCorsOrigins' | 'config' | 'prisma' | 'teamHostBaseDomain' | 'uoaAssuranceResolver'
> & {
  /** Test seam; production reads UOA's directory exactly as `/api/auth/me` does. */
  uoaDirectoryRefreshDeps?: UoaDirectoryRefreshDeps
}

/**
 * The accounts this browser is signed into, for the account menu, the team
 * switcher and the sign-in screen (docs/deployment-modes-and-auth-spec/
 * multiple-accounts.md).
 *
 * Public because the cookies are the proof: it lives under `/api/auth`, the
 * refresh cookies' path, and answers only for the sign-ins the browser
 * presented. It never rotates one. A named slot whose sign-in has ended for
 * good is cleared on the way out, so a browser does not keep sending cookies
 * for accounts that are gone.
 */
export const registerAuthAccountsRoute = (
  app: FastifyInstance,
  deps: AccountsRouteDeps,
): void => {
  app.get(SIGNED_IN_ACCOUNTS_PATH, { config: { public: true } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    // Same posture as the refresh route: the cookies are SameSite=None in
    // production, so a browser's cross-site request presents them. A present
    // Origin must be one this deployment serves; an absent one is not a
    // browser.
    const origin = request.headers.origin
    if (
      origin
      && !isOriginAllowed({
        allowedOrigins: deps.allowedCorsOrigins,
        mode: deps.config.mode,
        origin,
        teamHostBaseDomain: deps.teamHostBaseDomain,
      })
    ) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
      return reply
    }
    const { accounts, endedSlots } = await readSignedInAccounts(
      deps.prisma,
      readPresentedRefreshCookies(request),
      { uoaDirectoryRefreshDeps: { assuranceResolver: deps.uoaAssuranceResolver, ...deps.uoaDirectoryRefreshDeps },
        here: appOfRequest(request) },
    )
    for (const slot of endedSlots) clearAccountSlotCookie(reply, deps.config.mode, slot)
    return createApiResponse(SignedInAccountsResponseSchema.parse({ accounts }))
  })
}
