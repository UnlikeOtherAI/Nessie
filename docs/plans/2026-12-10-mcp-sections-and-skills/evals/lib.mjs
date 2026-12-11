// Shared guards, files and clients of the `projects.ticket-context` pilot harness (README.md in this folder).
//
// Cross-platform Node 24 ESM, no dependencies. Nothing here prints a password, a session token or an MCP
// credential: they are read from the file the seed wrote and kept in memory only.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PROTOCOL = 'mcp-p6-pilot/v1'
export const PILOT_SKILL = 'projects.ticket-context'
/** The arms of evals.md, "Arms": A1 no workflow skill, A2 the real one, A3 its placebo. */
export const ARMS = Object.freeze(['a1', 'a2', 'a3'])
export const LANES = Object.freeze(['paid', 'small'])
/** evals.md, "Banks": at least this many workflow tasks on each lane for a per-skill verdict. */
export const SAMPLE_PER_LANE = 65
/** The setting that lets a local stack serve the arms, and the header a request names one with (api/src/mcp/skill-eval.ts). */
export const EVAL_SETTING = 'NESSIE_MCP_SKILL_EVAL'
export const ARM_HEADER = 'x-nessie-skill-eval-arm'
/** The shared Maxis inference lock sets this for exactly one run; nothing is sent without it. */
export const LOCK = 'MCP_P6_INFERENCE_LOCK'

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export const fail = (script, message, code = 2) => {
  console.error(`${script}: ${message}`)
  process.exit(code)
}

export const env = (name, fallback) => {
  const value = process.env[name]?.trim()
  return value ? value : fallback
}

export const apiUrl = () => env('MCP_P6_API_URL', 'http://127.0.0.1:15460').replace(/\/+$/, '')
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
export const sha256 = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`
export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
export const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)

/** No receipt, key or credential may land in a repository: the folder must be absolute and outside every checkout. */
export const assertOutsideCheckout = (script, name, raw) => {
  if (!raw || !isAbsolute(raw)) fail(script, `${name} must be an absolute path outside any git checkout`)
  const root = resolve(raw)
  for (let at = root; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) fail(script, `${name} ${root} is inside a git checkout (${at})`)
    if (dirname(at) === at) break
  }
  return root
}

export const outDir = (script, ...sub) => {
  const dir = join(assertOutsideCheckout(script, 'MCP_P6_OUT_DIR', env('MCP_P6_OUT_DIR')), ...sub)
  mkdirSync(dir, { recursive: true })
  return dir
}

export const loadFixture = (script) => {
  const path = env('MCP_P6_FIXTURE_FILE', join(outDir(script), 'fixture.json'))
  if (!existsSync(path)) fail(script, `fixture file not found: ${path} (run seed-fixture.ts first)`)
  return readJson(path)
}

/** The synthetic people's sign-ins, from the file the seed wrote. Never printed. */
export const loadCredentials = (script) => {
  const path = env('MCP_P6_CREDENTIALS_FILE', join(outDir(script), 'credentials.json'))
  if (!existsSync(path)) fail(script, `credentials file not found: ${path} (written by the seed, mode 0600)`)
  const people = readJson(path)
  if (!people.ben?.email || !people.ben?.password) fail(script, `credentials file ${path} has no sign-in for Ben`)
  return people
}

/** The revision of the checkout a script runs in; MCP_P6_CHECKOUT overrides it. */
export const checkoutRevision = (scriptUrl) => {
  const checkout = env('MCP_P6_CHECKOUT', dirname(fileURLToPath(scriptUrl)))
  try {
    return execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

/** On every receipt and score: what ran, where, and whether it is the revision the runbook pins. */
export const runHeader = (scriptUrl, extra = {}) => {
  const revision = checkoutRevision(scriptUrl)
  const expected = env('MCP_P6_PINNED_REVISION') ?? null
  return {
    protocol: PROTOCOL,
    recordedAt: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    checkoutRevision: revision,
    pinnedRevision: expected,
    revisionMatches: expected === null ? null : revision === expected,
    apiUrl: apiUrl(),
    ...extra,
  }
}

/** DATABASE_URL must point at loopback and name exactly MCP_P6_DATABASE_NAME. Never prints the URL. */
export const assertLoopbackDatabase = (script) => {
  const raw = env('DATABASE_URL')
  if (!raw) fail(script, 'DATABASE_URL is not set')
  let url
  try {
    url = new URL(raw)
  } catch {
    fail(script, 'DATABASE_URL is not a URL')
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) fail(script, 'DATABASE_URL is not a postgres URL')
  if (!LOOPBACK.has(url.hostname)) fail(script, `database host must be loopback, not ${url.hostname}`)
  if (url.searchParams.has('host')) fail(script, 'DATABASE_URL must not redirect the host with ?host=')
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
  const expected = env('MCP_P6_DATABASE_NAME')
  if (!expected) fail(script, 'MCP_P6_DATABASE_NAME is not set; name the fixture database explicitly')
  if (name !== expected) fail(script, `DATABASE_URL names "${name}", MCP_P6_DATABASE_NAME is "${expected}"`)
  return { host: url.hostname, port: url.port || '5432', name }
}

// --- The API as a person reaches it ------------------------------------------------------------

export const apiCall = async (token, method, path, body) => {
  const response = await fetch(`${apiUrl()}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    method,
    signal: AbortSignal.timeout(60_000),
  })
  const text = await response.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { json = null }
  return { status: response.status, json, text }
}

/** Local password sign-in, `POST /api/auth/session` (api/src/routes/auth-login.ts). */
export const apiSignIn = async (script, { email, password }) => {
  const answer = await apiCall(null, 'POST', '/api/auth/session', { email, password })
  if (answer.status !== 200 || !answer.json?.data?.token) {
    fail(script, `local sign-in refused: HTTP ${answer.status} ${answer.json?.error?.code ?? ''}`.trim(), 3)
  }
  return answer.json.data.token
}

/**
 * Pair a program with a person through the product's device grant, never a minted credential:
 * `POST /mcp/auth/device` (api/src/routes/mcp-agent-auth.ts:87), the person's own approval on
 * `POST /api/mcp/agent-access/decide` (:213), then `POST /mcp/auth/token` (:130, RFC 8628 polling).
 */
export const pair = async (script, person, { clientName, scopes }) => {
  const started = await apiCall(null, 'POST', '/mcp/auth/device', { clientName, scopes })
  if (started.status !== 201 || !started.json?.device_code) {
    fail(script, `device authorization refused: HTTP ${started.status} ${started.json?.error?.code ?? ''}`.trim(), 5)
  }
  const device = started.json
  const session = await apiSignIn(script, person)
  const decided = await apiCall(session, 'POST', '/api/mcp/agent-access/decide',
    { approve: true, scopes, userCode: device.user_code })
  if (decided.status !== 200) {
    fail(script, `approval refused: HTTP ${decided.status} ${decided.json?.error?.code ?? ''}`.trim(), 5)
  }
  let interval = Math.max(5, Number(device.interval) || 5)
  const deadline = Date.now() + (Number(device.expires_in) || 600) * 1000
  while (Date.now() < deadline) {
    await sleep(interval * 1000)
    const polled = await apiCall(null, 'POST', '/mcp/auth/token', { deviceCode: device.device_code, label: clientName })
    if (polled.status === 201 && polled.json?.access_token) return { token: polled.json.access_token, session }
    if (polled.status === 400 && polled.json?.error === 'authorization_pending') continue
    if (polled.status === 400 && polled.json?.error === 'slow_down') {
      interval = Number(polled.json.interval) || interval + 5
      continue
    }
    fail(script, `token refused: HTTP ${polled.status} ${polled.json?.error ?? ''}`.trim(), 5)
  }
  return fail(script, 'the device code expired before the token was issued', 5)
}

/** Take the credential back: `POST /api/mcp/agent-access/credentials/:id/revoke` (mcp-agent-auth.ts:344). */
export const revoke = async (script, session, label) => {
  const listed = await apiCall(session, 'GET', '/api/mcp/agent-access/credentials')
  const credential = listed.json?.data?.credentials?.find(item => item.label === label && !item.revokedAt)
  if (!credential) return false
  const revoked = await apiCall(session, 'POST', `/api/mcp/agent-access/credentials/${credential.id}/revoke`, {})
  if (revoked.status !== 200) fail(script, `revoking "${label}" refused: HTTP ${revoked.status}`, 5)
  return true
}

// --- A paired MCP client over the real HTTP endpoint --------------------------------------------

export const parseRpc = (text, contentType) => {
  const messages = (contentType ?? '').includes('text/event-stream')
    ? text.split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)))
    : [text ? JSON.parse(text) : null]
  return messages
}

/**
 * Stateless streamable HTTP (api/src/routes/mcp-endpoint.ts): each POST is one JSON-RPC request and the
 * answer is JSON or a single SSE data line. `arm` is sent as a header; a stack without the evaluation
 * switch ignores it. Every request is appended to `log`.
 */
export const mcpClient = ({ token, arm }) => {
  let nextId = 0
  const log = []
  const request = async (method, params) => {
    nextId += 1
    const startedAt = Date.now()
    const response = await fetch(`${apiUrl()}/mcp`, {
      body: JSON.stringify({ id: nextId, jsonrpc: '2.0', method, params }),
      headers: {
        accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`,
        'content-type': 'application/json', ...(arm ? { [ARM_HEADER]: arm } : {}),
      },
      method: 'POST',
      signal: AbortSignal.timeout(120_000),
    })
    const text = await response.text()
    const answer = (parseRpc(text, response.headers.get('content-type')) ?? []).find(message => message?.id === nextId)
    log.push({ method, params, httpStatus: response.status, chars: text.length, ms: Date.now() - startedAt })
    if (!answer) throw new Error(`POST /mcp ${method}: HTTP ${response.status} carried no answer for id ${nextId}`)
    return answer
  }
  /** What a receipt keeps of a tool result: the answer's refusal facts, never its data. */
  const briefOf = (payload) => payload && typeof payload === 'object'
    ? Object.fromEntries(['code', 'scope', 'status', 'error', 'linked', 'hasMore']
      .filter(key => key in payload).map(key => [key, payload[key]]))
    : null
  const calls = []
  const call = async (name, args = {}) => {
    const answer = await request('tools/call', { name, arguments: args })
    const result = answer.result ?? null
    const text = (result?.content ?? []).filter(part => part.type === 'text').map(part => part.text).join('')
    let payload = null
    try { payload = text ? JSON.parse(text) : null } catch { payload = null }
    const rpcError = answer.error ? { code: answer.error.code, message: answer.error.message } : null
    calls.push({ name, arguments: args, isError: result?.isError === true, payload: briefOf(payload), rpcError,
      chars: text.length, ms: log.at(-1).ms })
    return { name, arguments: args, isError: result?.isError === true, text, payload, rpcError }
  }
  /** A call this client refused itself (the wrong-skill condition), recorded like any other. */
  const refuse = (name, args, payload) => {
    calls.push({ name, arguments: args, isError: true, payload: briefOf(payload), rpcError: null, chars: 0, ms: 0,
      refusedByClient: true })
    return JSON.stringify(payload)
  }
  const initialize = async (clientInfo) => {
    const answer = await request('initialize', { capabilities: {}, clientInfo, protocolVersion: '2025-06-18' })
    if (answer.error) throw new Error(`initialize refused: ${JSON.stringify(answer.error)}`)
    return answer.result
  }
  const listTools = async () => (await request('tools/list', {})).result?.tools ?? []
  return { call, refuse, initialize, listTools, log, calls }
}

/** The text of a tool result as a caller sees it, with its refusal code or required scope when it has one. */
export const refusalOf = (call) => call.payload?.code ?? call.payload?.scope ?? (call.rpcError ? `rpc:${call.rpcError.code}` : null)
