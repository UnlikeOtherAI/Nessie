// The authentication half of the fixture server: every answer the app's own sign-in reads
// (`SessionAuthority.swift`, `SessionCore.kt`, `mobile/src/core/sign-in/flow.ts`), in the shapes of
// `@nessie/schemas` and `api/src/contracts/auth.ts`. `sign-in.check.mjs` parses them with those schemas.
// The account, the codes and the bearers are made up, and only this loopback server accepts them.
import { createHash, randomUUID } from 'node:crypto'

/** What a journey types under "One-off login code". A real code works once; this one always works. */
export const SIGN_IN_CODE = 'nessie-fixture-one-off-login-code-000000000'
/** The bootstrap token of an empty installation. */
export const FIRST_RUN_TOKEN = 'f1f1f1f1-0000-4000-8000-000000000001'
/** The bearer the fixtures check. Every bearer issued here reaches them as this one. */
export const FIXTURE_BEARER = 'Bearer connected-mail-e2e-token'
const CALLBACK = 'nessie://auth/callback'
const PROVIDER = { providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI', enabled: true, autoRedirect: false }
const PROVIDER_TYPES = ['oidc', 'saml', 'uoa', 'local-bootstrap', 'custom']
const CLIENTS = ['native-ios', 'native-android']
const SLOT = /^[0-9a-f]{16}$/
const CREDENTIAL = /^fixture\.([0-9a-f-]{36})\.(\d+)$/

const answer = (status, data, headers) => ({ status, json: { data }, headers })
const refuse = (status, code, message, headers) => ({ status, json: { error: { code, message } }, headers })
const pick = (from, names) => Object.fromEntries(
  names.filter(name => from[name] !== undefined).map(name => [name, from[name]]))

const cookieOf = slot => slot ? 'nessie_refresh_' + slot : 'nessie_refresh'
const setCookie = (slot, value) => ({ 'set-cookie': cookieOf(slot) + '=' + value
  + '; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=' + (value ? 2592000 : 0) })
/** The refresh cookies of a request, by account slot. The first account has none. */
function credentials(header = '') {
  const found = new Map()
  for (const pair of header.split(';')) {
    const [, slot, value] = /^\s*nessie_refresh(?:_([0-9a-f]{16}))?=(.+?)\s*$/.exec(pair) ?? []
    if (value) found.set(slot ?? null, value)
  }
  return found
}

/**
 * @param {object} options
 * @param {() => Promise<object>} options.readMe the active fixture's own `GET /api/auth/me` record
 * @param {(me: object) => object} [options.renewed] what a renewal says about the person, when it differs
 * @param {boolean} [options.refused] every renewal is refused, as after a sign-out elsewhere
 * @param {boolean} [options.firstRun] an empty installation, until its first account exists
 */
export function createNativeSignIn({ readMe, renewed = me => me, refused = false, firstRun = false }) {
  let empty = firstRun
  let signIns = 0
  let rotation = 0
  /** Each sign-in's newest credential by number, or null once it is over; and each bearer's sign-in. */
  const sessions = new Map()
  const issued = new Map()
  /** Sign-ins the system browser is on its way with, and the codes it brings back. */
  const asked = new Map()
  const codes = new Map()

  const issue = (session, slot, me, status = 200) => {
    // The app takes a renewal that brings the refused bearer again for a refusal, so each one is new.
    const token = 'fixture-bearer-' + randomUUID()
    const number = (sessions.get(session) ?? 0) + 1
    sessions.set(session, number)
    issued.set('Bearer ' + token, session)
    return answer(status, { token, me }, setCookie(slot, 'fixture.' + session + '.' + number))
  }
  const signIn = async (slot, status) => {
    signIns++
    return issue(randomUUID(), slot, describe(await readMe()), status)
  }
  /**
   * The sign-in a credential still opens, or null. One this process has not seen is from before the
   * server was restarted, which a journey does while the app stays signed in.
   */
  const sessionOf = credential => {
    const [, session, number] = CREDENTIAL.exec(credential ?? '') ?? []
    if (!session) return null
    if (!sessions.has(session)) sessions.set(session, Number(number))
    return sessions.get(session) === Number(number) ? session : null
  }

  /** The person's record as `MeResponseSchema` has it. The web's fixtures leave out what its parser fills in. */
  const describe = me => ({
    ...me,
    auth: PROVIDER_TYPES.includes(me.auth.providerType) ? me.auth : { ...me.auth, providerType: 'local-bootstrap' },
    context: { teamInterface: 'work', supervised: false, ageBand: null, ...me.context },
    user: { superAdmin: false, safeguardingReviewer: false, ...me.user },
  })

  /** The bearer as the fixtures know it, or null for one that was never issued or whose sign-in ended. */
  const bearer = header => {
    if (!header?.startsWith('Bearer fixture-bearer-')) return header
    return issued.has(header) ? FIXTURE_BEARER : null
  }

  const authorize = (providerId, query, origin) => {
    if (providerId !== PROVIDER.providerId) return refuse(404, 'PROVIDER_NOT_FOUND', 'Auth provider was not found')
    const { state, codeChallenge, redirectUri } = Object.fromEntries(query)
    if (!state || !codeChallenge || redirectUri !== CALLBACK) {
      return refuse(400, 'INVALID_REQUEST', 'Check the sign-in request')
    }
    const request = randomUUID()
    asked.set(request, { state, codeChallenge, redirectUri })
    return answer(200, { authorizeUrl: origin + '/__sign-in?request=' + request })
  }

  /** The provider's page in the system browser: it asks nothing and returns to the app at once. */
  const browser = request => {
    const pending = asked.get(request)
    if (!pending) return refuse(404, 'NOT_FOUND', 'This sign-in is over')
    asked.delete(request)
    const code = randomUUID()
    codes.set(code, pending)
    const back = new URLSearchParams({ code, state: pending.state })
    return { status: 302, headers: { location: pending.redirectUri + '?' + back } }
  }

  const exchange = (body, slot) => {
    const pending = codes.get(body.code)
    codes.delete(body.code)
    const challenge = createHash('sha256').update(body.codeVerifier ?? '').digest('base64url')
    if (body.providerId !== PROVIDER.providerId || pending?.codeChallenge !== challenge
      || pending.redirectUri !== body.redirectUri) {
      return refuse(401, 'INVALID_CREDENTIALS', 'The sign-in could not be completed')
    }
    return signIn(slot)
  }

  const bootstrap = (body, slot) => {
    if (!empty) return refuse(409, 'BOOTSTRAP_DISABLED', 'Bootstrap is no longer available')
    if (body.bootstrapToken !== FIRST_RUN_TOKEN) return refuse(401, 'TOKEN_INVALID', 'Invalid bootstrap token')
    if (!body.displayName || !body.email?.includes('@') || !(body.password?.length >= 8)) {
      return refuse(400, 'INVALID_REQUEST', 'Check the account details')
    }
    empty = false
    return signIn(slot, 201)
  }

  /** A credential works once: the renewal that uses it replaces it. */
  const refresh = async (cookies, slot) => {
    // Read before the credential is looked at, so that two renewals cannot both use it.
    const me = describe(renewed(await readMe()))
    const credential = cookies.get(slot)
    if (!credential) return refuse(401, 'NO_REFRESH_TOKEN', 'No refresh token')
    const session = sessionOf(credential)
    if (!session || refused) {
      return refuse(401, 'REFRESH_INVALID', 'Refresh token is invalid or expired', setCookie(slot, ''))
    }
    rotation++
    return issue(session, slot, me)
  }

  const signOut = (cookies, slot) => {
    const session = sessionOf(cookies.get(slot))
    if (session) sessions.set(session, null)
    for (const [token, owner] of issued) if (owner === session) issued.delete(token)
    return { status: 204, headers: setCookie(slot, '') }
  }

  /** Reads every sign-in the device shows, renews none, and clears those that are over. */
  const accounts = async cookies => {
    const me = describe(await readMe())
    const rows = []
    const ended = []
    for (const [slot, credential] of cookies) {
      if (!sessionOf(credential)) ended.push(setCookie(slot, '')['set-cookie'])
      else rows.push({
        slot, user: pick(me.user, ['avatarUrl', 'displayName', 'email', 'id']),
        auth: pick(me.auth, ['providerId', 'providerType']),
        context: pick(me.context, ['organizationId', 'projectId', 'teamId']),
        ...pick(me, ['memberships', 'uoaTeams']),
      })
    }
    return answer(200, { accounts: rows }, ended.length ? { 'set-cookie': ended } : undefined)
  }

  /** `{ status, headers, json }`, or null for a request that is not about signing in. */
  const respond = async ({ method, url, headers, body }) => {
    const { origin, pathname, searchParams } = url
    if (method === 'GET' && pathname === '/__sign-in') return browser(searchParams.get('request'))
    if (method === 'GET' && pathname === '/api/auth/providers') return answer(200, empty ? [] : [PROVIDER])
    const provider = /^\/api\/auth\/providers\/([^/]+)\/authorize$/.exec(pathname)?.[1]
    if (method === 'GET' && provider) return authorize(decodeURIComponent(provider), searchParams, origin)
    // Without a bearer this says whether the installation still waits for its first account.
    if (method === 'GET' && pathname === '/api/auth/me' && !headers.authorization) {
      return empty ? answer(200, { bootstrapMode: true, bootstrapUrl: '/bootstrap' })
        : refuse(401, 'AUTH_REQUIRED', 'Authentication required')
    }
    const slot = headers['x-nessie-account-slot'] ?? null
    const run = {
      'POST /api/auth/session': () => exchange(body, slot),
      'DELETE /api/auth/session': () => signOut(credentials(headers.cookie), slot),
      'POST /api/auth/debug-login/redeem': () => body.token === SIGN_IN_CODE ? signIn(slot)
        : refuse(401, 'LOGIN_CODE_INVALID', 'This login code is invalid.'),
      'POST /api/auth/bootstrap': () => bootstrap(body, slot),
      'POST /api/auth/refresh': () => refresh(credentials(headers.cookie), slot),
      'GET /api/auth/accounts': () => accounts(credentials(headers.cookie)),
    }[method + ' ' + pathname]
    if (!run) return null
    if (headers.origin && headers.origin !== origin) {
      return refuse(403, 'ORIGIN_FORBIDDEN', 'A permitted browser origin is required')
    }
    if (!CLIENTS.includes(headers['x-nessie-session-client'])) {
      return refuse(400, 'NATIVE_CLIENT_REQUIRED', 'This fixture answers the apps')
    }
    if (slot !== null && !SLOT.test(slot)) return refuse(400, 'INVALID_ACCOUNT_SLOT', 'Check the account slot')
    return run()
  }

  return { respond, bearer, describe, state: () => ({ signIns, rotation }) }
}
