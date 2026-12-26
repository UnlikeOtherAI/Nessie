// A loopback Nessie for the native Nessie Family app: sign-in as the real routes do it, and the
// Carter family behind it, with the answers the real routes give (`households.mjs`).
//
// Signing in: `GET /api/auth/providers/uoa/authorize` returns this server's own sign-in page,
// which hands the app a code the way the provider's page does; the app exchanges it, and from
// then on renews with the credential the answer set. The walkthrough steers it with:
//   POST /__reset                      start again
//   GET  /__state                      what the server holds
//   POST /__who?person=tom             who the sign-in page signs in next (parent, jo, tom, mia, alex)
//   POST /__keep?person=tom            forget every stored sign-in but that person's (nobody's without one)
//   POST /__set?tokenLife=125          how long access lasts, in seconds
//   POST /__set?landsOutside=1         sign-in arrives in a team that is no family
//   POST /__set?switchRefused=1        the provider wants the person there before a family opens
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { ALEX, blank, carters } from './households.mjs'
import { account } from './routes-people.mjs'
import './routes-chat.mjs'
import './routes-plan.mjs'
import './routes-things.mjs'
import { Answer, Refusal, found, route } from './routing.mjs'

const REDIRECT = 'nessie-family://auth/callback'
const COOKIE = 'nessie_refresh'
let world

/** The stored sign-ins outlive a reset, as they outlive a restart of the app: they open the new Carters. */
function reset() {
  for (const stream of world?.streams ?? []) stream.response.end()
  const home = carters()
  const kept = [...world?.credentials ?? []].filter(([, { key }]) => home.people[key])
  world = {
    // Sarah has a second family, so Me has somewhere to switch to.
    homes: [home, blank('Beach house', home.people.parent)], loose: { alex: ALEX },
    outside: { org: randomUUID(), team: randomUUID() }, preferences: {}, sessions: new Map(),
    credentials: new Map(kept.map(([value, { key }]) => [value, { key, home }])),
    codes: new Map(), made: new Map(), streams: new Set(), who: 'parent', tokenLife: 3600, landsOutside: false,
    switchRefused: false, signIns: 0, renewals: 0, signOuts: 0, events: 0,
    emit(thread, name) {
      this.events += 1
      for (const stream of this.streams) {
        if (stream.thread === thread || stream.thread === '*') stream.response.write(`event: ${name}\nid: ${this.events}\ndata: {}\n\n`)
      }
    },
  }
}

const encoded = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
/** Access shaped like the real token: the app reads when it runs out from the token itself. */
function access(key, home) {
  const exp = Math.floor(Date.now() / 1000) + world.tokenLife
  const token = [encoded({ alg: 'none', typ: 'JWT' }), encoded({ sub: key, exp, jti: randomUUID() }), 'example'].join('.')
  world.sessions.set(token, { key, home, exp })
  return token
}
function credential(key, home) {
  const value = randomBytes(32).toString('base64url')
  world.credentials.set(value, { key, home })
  return value
}
/** A sign-in or a renewal's answer: access, who it is for, and the next renewal credential. */
function grant(key, home) {
  return new Answer({
    data: { token: access(key, home), me: account(world, key, home) },
    headers: { 'set-cookie': `${COOKIE}=${credential(key, home)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=2592000` },
  })
}
const familiesOf = (key) => world.homes.filter((home) => home.people[key])
const held = (request) => /(?:^|;\s*)nessie_refresh=([A-Za-z0-9_-]+)/.exec(request.headers.cookie ?? '')?.[1]
function session(request) {
  const token = (request.headers.authorization ?? '').replace(/^Bearer /, '')
  // The Android page probe asks as somebody by their name alone.
  if (world.homes[0].people[token]) return { key: token, home: world.homes[0], exp: Infinity }
  const known = world.sessions.get(token)
  if (!known) throw new Refusal(401, 'UNAUTHORIZED')
  if (known.exp * 1000 < Date.now()) throw new Refusal(401, 'TOKEN_EXPIRED')
  return known
}
/** A browser keeps the credential in a cookie jar; an app has to say that it keeps its own. */
function native(request) {
  if (!['native-ios', 'native-android'].includes(request.headers['x-nessie-session-client'])) {
    throw new Refusal(400, 'SESSION_CLIENT_REQUIRED')
  }
}

/** The sign-in routes (`api/src/routes/auth-login.ts`, `auth-refresh.ts`). */
function signIn(request, url, body) {
  const path = url.pathname
  const method = request.method
  if (method === 'GET' && path === '/api/auth/providers') {
    return [{ providerId: 'uoa', type: 'uoa', label: 'UnlikeOtherAI', enabled: true, autoRedirect: true, url: null, teamSignIn: true }]
  }
  if (method === 'GET' && path === '/api/auth/providers/uoa/authorize') {
    const query = url.searchParams
    if (query.get('redirectUri') !== REDIRECT) throw new Refusal(400, 'REDIRECT_NOT_ALLOWED')
    if (!/^[A-Za-z0-9_-]{43}$/.test(query.get('codeChallenge') ?? '') || !query.get('state')) throw new Refusal(400, 'VALIDATION_ERROR')
    const page = new URL('/__sign-in', `http://${request.headers.host}`)
    for (const name of ['codeChallenge', 'state', 'teamHint']) if (query.get(name)) page.searchParams.set(name, query.get(name))
    return { authorizeUrl: page.href }
  }
  if (method === 'POST' && path === '/api/auth/session') {
    native(request)
    // Another of the person's families, opened from the sign-in they have (`teamSession`, `auth-login-recovery.ts`).
    if (body.teamSession) {
      const asking = session(request)
      const home = world.homes.find((row) => row.external.team === body.expectedTeam?.teamId)
      if (!home?.people[asking.key]) throw new Refusal(403, 'TEAM_NOT_AVAILABLE')
      if (world.switchRefused) throw new Refusal(403, 'INTERACTION_REQUIRED')
      return grant(asking.key, home)
    }
    const code = world.codes.get(body.code)
    world.codes.delete(body.code)
    const proof = createHash('sha256').update(String(body.codeVerifier ?? '')).digest('base64url')
    if (!code || body.providerId !== 'uoa' || body.redirectUri !== REDIRECT || proof !== code.challenge) {
      throw new Refusal(401, 'EXTERNAL_AUTH_FAILED')
    }
    world.signIns += 1
    if (body.locale) world.preferences[code.key] = { ...world.preferences[code.key], language: body.locale }
    return grant(code.key, code.home)
  }
  if (method === 'POST' && path === '/api/auth/refresh') {
    native(request)
    const kept = held(request)
    if (!kept) throw new Refusal(401, 'NO_REFRESH_TOKEN')
    const known = world.credentials.get(kept)
    // A credential works once.
    world.credentials.delete(kept)
    if (!known) throw new Refusal(401, 'REFRESH_INVALID')
    world.renewals += 1
    // A language chosen in the app travels with a renewal: the identity provider keeps it.
    if (body.locale) world.preferences[known.key] = { ...world.preferences[known.key], language: body.locale }
    return grant(known.key, known.home)
  }
  if (method === 'POST' && path === '/api/auth/uoa/team') {
    native(request)
    const asking = session(request)
    const kept = held(request)
    if (!kept || !world.credentials.has(kept)) throw new Refusal(401, 'REFRESH_INVALID')
    const home = world.homes.find((row) => row.external.org === body.organizationId && row.external.team === body.teamId)
    if (!home?.people[asking.key]) throw new Refusal(403, 'TEAM_SWITCH_FORBIDDEN')
    if (world.switchRefused) throw new Refusal(403, 'INTERACTION_REQUIRED')
    world.credentials.delete(kept)
    return grant(asking.key, home)
  }
  if (method === 'DELETE' && path === '/api/auth/session') {
    world.sessions.delete((request.headers.authorization ?? '').replace(/^Bearer /, ''))
    world.credentials.delete(held(request))
    world.signOuts += 1
    return { signedOut: true }
  }
  if (method === 'POST' && path === '/api/v1/identity/teams/organizations') {
    const asking = session(request)
    if (body.interface !== 'family' || !String(body.name ?? '').trim() || !body.idempotencyKey) throw new Refusal(400, 'VALIDATION_ERROR')
    let home = world.made.get(body.idempotencyKey)
    if (!home) {
      const maker = asking.home?.people[asking.key] ?? world.loose[asking.key]
      home = blank(String(body.name).trim(), maker)
      world.made.set(body.idempotencyKey, home)
      world.homes.push(home)
    }
    return new Answer({
      status: 201,
      data: {
        externalOrgId: home.external.org, externalTeamId: home.external.team, organizationId: home.org, teamId: home.team,
        name: home.name, interface: 'family',
      },
    })
  }
  return undefined
}

/** The provider's page, as far as an app can tell: it knows who is there and hands back a code. */
function signInPage(url) {
  const query = url.searchParams
  const key = world.who
  const hinted = world.homes.find((home) => home.external.team === query.get('teamHint') && home.people[key])
  const home = hinted ?? (world.landsOutside ? null : familiesOf(key)[0] ?? null)
  if (url.pathname === '/__sign-in/go') {
    const code = randomBytes(24).toString('base64url')
    world.codes.set(code, { key, home, challenge: query.get('codeChallenge') })
    // Asking for a family by name is what the provider wanted: the next switch is let through.
    if (hinted) world.switchRefused = false
    const back = new URL(REDIRECT)
    back.searchParams.set('code', code)
    back.searchParams.set('state', query.get('state') ?? '')
    return new Answer({ status: 302, headers: { location: back.href }, body: '' })
  }
  const name = (familiesOf(key)[0]?.people[key] ?? world.loose[key]).displayName
  const next = '/__sign-in/go' + url.search
  const body = `<!doctype html><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="2;url=${next.replaceAll('&', '&amp;')}">`
    + `<body style="font: 17px -apple-system; margin: 48px 24px"><h1 style="font-size: 22px">Example sign-in</h1><p>Signing in as ${name}.</p>`
  return new Answer({ body, type: 'text/html; charset=utf-8' })
}

/** What the walkthrough reads back: the Carters' things, and how the app has signed in. */
function state() {
  const home = world.homes[0]
  const shelfOf = (spaceId) => Object.entries(home.spaces).find(([, id]) => id === spaceId)?.[0].split(':')[0] ?? ''
  return {
    tasks: home.tasks, events: home.events, boards: home.boards, sent: home.sent,
    notes: home.pages.map((row) => ({ title: row.title, text: row.latestVersion.body, status: row.status, shelf: shelfOf(row.spaceId), kind: row.kind })),
    logins: home.secrets.map((row) => ({ purpose: row.description, userName: row.userName, status: row.status })),
    rules: [...Object.values(home.rules).flat(), ...home.rulesForAll].map((row) => row.text),
    helpers: home.helpers.map((row) => ({ name: row.name, key: row.recruitKey, access: [...home.access[row.id]] })),
    rooms: home.rooms.map((row) => ({ label: row.label, topic: row.topic, members: [...row.members], helpers: row.helpers.size })),
    invitations: home.invitations.map((row) => ({ email: row.email, name: row.name, status: row.status, child: row.supervision !== null })),
    people: Object.values(home.people).map((row) => ({ name: row.displayName, supervised: row.supervised, ageBand: row.ageBand })),
    settings: Object.fromEntries(Object.values(home.people).map((row) => [row.key, JSON.stringify(home.settings[row.id] ?? {})])),
    languages: Object.fromEntries(Object.entries(world.preferences).map(([key, kept]) => [key, kept.language ?? ''])),
    families: world.homes.map((row) => row.name), keepers: home.safeProject.members.size, devices: home.devices.length,
    signIns: world.signIns, renewals: world.renewals, signOuts: world.signOuts, sessions: world.sessions.size,
    credentials: world.credentials.size,
  }
}

function hook(request, url) {
  const query = url.searchParams
  if (url.pathname.startsWith('/__sign-in')) return signInPage(url)
  if (url.pathname === '/__reset') reset()
  if (url.pathname === '/__who') world.who = found(query.get('person'))
  if (url.pathname === '/__set') {
    if (query.has('tokenLife')) world.tokenLife = Number(query.get('tokenLife'))
    if (query.has('landsOutside')) world.landsOutside = query.get('landsOutside') === '1'
    if (query.has('switchRefused')) world.switchRefused = query.get('switchRefused') === '1'
  }
  if (url.pathname === '/__keep') {
    for (const [value, { key }] of world.credentials) if (key !== query.get('person')) world.credentials.delete(value)
    world.sessions.clear()
  }
  return state()
}

/** The one file of a multipart upload (`ChatAPI.upload`). */
function upload(request, raw) {
  const boundary = /boundary=(.+)$/.exec(request.headers['content-type'] ?? '')?.[1]
  if (!boundary) return null
  const marker = Buffer.from('--' + boundary)
  for (let start = raw.indexOf(marker); start >= 0;) {
    const end = raw.indexOf(marker, start + marker.length)
    if (end < 0) break
    const part = raw.subarray(start + marker.length + 2, end - 2)
    const split = part.indexOf('\r\n\r\n')
    const head = part.subarray(0, split).toString('utf8')
    const name = /filename="([^"]*)"/.exec(head)?.[1]
    if (name !== undefined) {
      return { name, mime: /Content-Type: (.+)/i.exec(head)?.[1].trim() ?? 'application/octet-stream', bytes: part.subarray(split + 4) }
    }
    start = end
  }
  return null
}

function respond(request, url, raw) {
  if (url.pathname.startsWith('/__')) return hook(request, url)
  const multipart = (request.headers['content-type'] ?? '').startsWith('multipart/form-data')
  const body = multipart || raw.length === 0 ? null : JSON.parse(raw.toString('utf8'))
  const signed = signIn(request, url, body ?? {})
  if (signed !== undefined) return signed
  const asking = session(request)
  if (!asking.home) throw new Refusal(403, 'TEAM_REQUIRED')
  const match = found(route(request.method, url.pathname))
  return match.handler({
    world, home: asking.home, key: asking.key, asker: found(asking.home.people[asking.key], 'USER_NOT_FOUND'), params: match.params,
    query: url.searchParams, body: body ?? {}, headers: request.headers, file: multipart ? upload(request, raw) : null,
  })
}

reset()
const server = createServer(async (request, response) => {
  const parts = []
  for await (const part of request) parts.push(part)
  const url = new URL(request.url, `http://${request.headers.host}`)
  let answer
  try {
    const result = respond(request, url, Buffer.concat(parts))
    answer = result instanceof Answer ? result : new Answer({ data: result })
  } catch (error) {
    if (!(error instanceof Refusal)) console.log('FAILED', request.method, url.pathname, error.stack)
    answer = new Answer({ status: error.status ?? 500, error: { code: error.message, message: error.message } })
  }
  if (!url.pathname.startsWith('/__') || url.pathname.startsWith('/__sign-in')) console.log(request.method, url.pathname + url.search.slice(0, 60), answer.status)
  if (answer.stream) {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    response.write(': open\n\n')
    const stream = { thread: answer.stream, response }
    world.streams.add(stream)
    request.on('close', () => world.streams.delete(stream))
    return
  }
  if (answer.body !== undefined) {
    response.writeHead(answer.status, { 'content-type': answer.type ?? 'text/plain', 'cache-control': 'no-store', ...answer.headers })
    response.end(answer.body)
    return
  }
  if (answer.status === 204) {
    response.writeHead(204).end()
    return
  }
  const reply = answer.error ? { error: answer.error } : { data: answer.data, meta: answer.meta ?? { hasMore: false, nextCursor: null, prevCursor: null } }
  response.writeHead(answer.status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...answer.headers })
  response.end(JSON.stringify(reply))
})
// Port 0 lets the system choose a free one; the line below tells run.sh which.
server.listen(Number(process.env.FAMILY_PORT ?? 6533), '127.0.0.1', () => console.log(`ready ${server.address().port}`))
