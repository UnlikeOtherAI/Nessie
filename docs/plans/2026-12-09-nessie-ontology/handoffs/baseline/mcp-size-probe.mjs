// Ontology step 0 baseline: characters an MCP client gets back for the discovery and read calls
// (README.md). Pairs through the product's supported device grant only — never a minted credential:
//
//   POST /mcp/auth/device                    api/src/routes/mcp-agent-auth.ts:87-128 (public, JSON)
//   the member approves in the admin         /settings/security?code=… (router.tsx:550) → PairAgentDialog.tsx:32-129,
//                                            "Allow" → POST /api/mcp/agent-access/decide (mcp-agent-auth.ts:213-274)
//   POST /mcp/auth/token {deviceCode}        mcp-agent-auth.ts:130-163 (RFC 8628 polling: 400 {error})
//   POST /mcp  JSON-RPC, Bearer credential   api/src/routes/mcp-endpoint.ts:137-158, stateless (:363-367)
//
// This is not the memory (remember.ninja) pairing. If any step refuses, the probe stops and records the
// route, the HTTP status and the refusal code as the blocker. The MCP credential stays in memory and is
// revoked at the end (POST /api/mcp/agent-access/credentials/:id/revoke, mcp-agent-auth.ts:344) unless
// --keep-credential is given. Writes mcp/mcp-size-probe.json and one file per call to BASELINE_OUT_DIR.
import { join } from 'node:path'

import {
  apiCall, apiSignIn, apiUrl, baseUrl, fail, launchChromium, loadFixture, loadMemberCredentials, newContext, outDir,
  runHeader, signInThroughUi, writeJson,
} from './baseline-lib.mjs'

const SCRIPT = 'mcp-size-probe'
const fixture = loadFixture(SCRIPT)
const credentials = loadMemberCredentials(SCRIPT)
const out = outDir(SCRIPT, 'mcp')
const keepCredential = process.argv.includes('--keep-credential')
const SCOPES = ['boards_read', 'documents_read', 'clients_read']
const label = `ontology-baseline-probe-${Date.now()}`
const steps = []
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

const finish = (outcome, extra = {}) => {
  const file = join(out, 'mcp-size-probe.json')
  writeJson(file, { ...runHeader(import.meta.url, { script: SCRIPT }), scopesRequested: SCOPES, outcome, steps, ...extra })
  console.log(`${outcome}; wrote ${file}`)
}
const blocked = (blocker) => {
  finish('BLOCKED', { blocker })
  process.exit(6)
}

// 1. Device authorization.
const start = await fetch(`${apiUrl()}/mcp/auth/device`, {
  body: JSON.stringify({ clientName: 'Ontology baseline probe', scopes: SCOPES }),
  headers: { 'content-type': 'application/json' }, method: 'POST',
})
const device = await start.json().catch(() => null)
steps.push({ step: 'device authorization', route: 'POST /mcp/auth/device', status: start.status,
  verificationUri: device?.verification_uri ?? null, interval: device?.interval ?? null })
if (start.status !== 201 || !device?.device_code) {
  blocked({ route: 'POST /mcp/auth/device', status: start.status, code: device?.error?.code ?? device?.error ?? null })
}

// 2. The member approves it on the real page, with every requested scope ticked (the dialog's default).
const browser = await launchChromium()
try {
  const storageState = await signInThroughUi(browser, credentials).catch((error) => fail(SCRIPT, error.message, 3))
  const context = await newContext(browser, { storageState })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(120_000)
  const pending = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/mcp/agent-access/pending',
    { timeout: 60_000 }).catch(() => null)
  await page.goto(`${baseUrl()}/settings/security?code=${encodeURIComponent(device.user_code)}`,
    { waitUntil: 'domcontentloaded' })
  const lookup = await pending
  const lookupBody = lookup ? await lookup.json().catch(() => null) : null
  steps.push({ step: 'pending lookup', route: 'GET /api/mcp/agent-access/pending', status: lookup?.status() ?? null,
    code: lookupBody?.error?.code ?? null })
  if (!lookup || lookup.status() !== 200) {
    blocked({ route: 'GET /api/mcp/agent-access/pending', status: lookup?.status() ?? null,
      code: lookupBody?.error?.code ?? 'no lookup was made' })
  }
  const allow = page.getByRole('button', { exact: true, name: 'Allow' })
  try {
    await allow.waitFor({ state: 'visible', timeout: 30_000 })
    const enabledBy = Date.now() + 30_000
    while (!(await allow.isEnabled())) {
      if (Date.now() > enabledBy) throw new Error('Allow stayed disabled')
      await sleep(250)
    }
  } catch {
    blocked({ route: '/settings/security (Pair an agent dialog)', status: null,
      code: 'ALLOW_UNAVAILABLE: no active project and team on the session, or no scope granted (PairingDecision.tsx)' })
  }
  const decided = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/mcp/agent-access/decide',
    { timeout: 60_000 })
  await allow.click()
  const decision = await decided
  const decisionBody = await decision.json().catch(() => null)
  steps.push({ step: 'approve', route: 'POST /api/mcp/agent-access/decide', status: decision.status(),
    code: decisionBody?.error?.code ?? null })
  if (decision.status() !== 200) {
    blocked({ route: 'POST /api/mcp/agent-access/decide', status: decision.status(), code: decisionBody?.error?.code ?? null })
  }
  await context.close()
} finally {
  await browser.close()
}

// 3. The client polls for its credential.
let interval = Math.max(5, Number(device.interval) || 5)
let mcpToken = null
const deadline = Date.now() + (Number(device.expires_in) || 600) * 1000
while (!mcpToken && Date.now() < deadline) {
  await sleep(interval * 1000)
  const response = await fetch(`${apiUrl()}/mcp/auth/token`, {
    body: JSON.stringify({ deviceCode: device.device_code, label }),
    headers: { 'content-type': 'application/json' }, method: 'POST',
  })
  const body = await response.json().catch(() => null)
  if (response.status === 201 && body?.access_token) {
    mcpToken = body.access_token
    steps.push({ step: 'token', route: 'POST /mcp/auth/token', status: 201, scope: body.scope, expiresAt: body.expires_at })
  } else if (response.status === 400 && body?.error === 'authorization_pending') {
    continue
  } else if (response.status === 400 && body?.error === 'slow_down') {
    interval = Number(body.interval) || interval + 5
  } else {
    blocked({ route: 'POST /mcp/auth/token', status: response.status, code: body?.error?.code ?? body?.error ?? null })
  }
}
if (!mcpToken) blocked({ route: 'POST /mcp/auth/token', status: 400, code: 'expired_token (client-side deadline)' })

// 4. The calls. Stateless streamable HTTP: each POST is one JSON-RPC request; the answer may be SSE.
let rpcId = 0
const rpc = async (name, method, params) => {
  rpcId += 1
  const response = await fetch(`${apiUrl()}/mcp`, {
    body: JSON.stringify({ id: rpcId, jsonrpc: '2.0', method, params }),
    headers: { accept: 'application/json, text/event-stream', authorization: `Bearer ${mcpToken}`,
      'content-type': 'application/json' },
    method: 'POST',
  })
  const raw = await response.text()
  const messages = (response.headers.get('content-type') ?? '').includes('text/event-stream')
    ? raw.split('\n').filter((line) => line.startsWith('data:')).map((line) => JSON.parse(line.slice(5)))
    : [JSON.parse(raw || 'null')]
  const answer = messages.find((message) => message?.id === rpcId) ?? messages.at(-1) ?? null
  const result = answer?.result ?? null
  const text = (result?.content ?? []).filter((item) => item.type === 'text').map((item) => item.text).join('')
  writeJson(join(out, `${String(rpcId).padStart(2, '0')}-${name}.json`), { method, params, answer })
  return {
    name, method, params, httpStatus: response.status, contentType: response.headers.get('content-type'),
    httpBodyChars: raw.length,
    resultJsonChars: result ? JSON.stringify(result).length : 0,
    contentTextChars: text.length,
    structuredContentChars: result?.structuredContent ? JSON.stringify(result.structuredContent).length : 0,
    isError: Boolean(result?.isError), rpcError: answer?.error ?? null,
    toolCount: Array.isArray(result?.tools) ? result.tools.length : undefined,
  }
}

const calls = []
calls.push(await rpc('initialize', 'initialize', { capabilities: {}, clientInfo: { name: 'ontology-baseline-probe',
  version: '1' }, protocolVersion: '2025-03-26' }))
calls.push(await rpc('tools-list', 'tools/list', {}))
calls.push(await rpc('nessie_tool_section_list', 'tools/call', { arguments: {}, name: 'nessie_tool_section_list' }))
for (const section of ['projects', 'documents', 'clients-people']) {
  calls.push(await rpc(`nessie_tool_section_get-${section}`, 'tools/call',
    { arguments: { section }, name: 'nessie_tool_section_get' }))
}
// Section tools run through the documented read runner (api/src/mcp/server.ts:230-239).
calls.push(await rpc('nessie_board_get', 'tools/call', { name: 'nessie_tool_run_read', arguments: {
  arguments: { boardId: fixture.project.boardId, projectId: fixture.project.id }, name: 'nessie_board_get' } }))
calls.push(await rpc('nessie_doc_list', 'tools/call', { name: 'nessie_tool_run_read', arguments: {
  arguments: { spaceId: fixture.knowledge.spaceId }, name: 'nessie_doc_list' } }))

// 5. Take the credential back.
let revoked = 'kept (--keep-credential)'
if (!keepCredential) {
  const session = await apiSignIn(SCRIPT, credentials)
  const list = await apiCall(session, 'GET', '/api/mcp/agent-access/credentials')
  const credential = list.json?.data?.credentials?.find((item) => item.label === label && !item.revokedAt)
  const revoke = credential
    ? await apiCall(session, 'POST', `/api/mcp/agent-access/credentials/${credential.id}/revoke`, {})
    : null
  revoked = revoke ? `HTTP ${revoke.status}` : 'not found by label'
}
mcpToken = null
finish(calls.every((call) => call.httpStatus === 200 && !call.rpcError && !call.isError) ? 'RECORDED' : 'RECORDED_WITH_ERRORS',
  { label, calls, credentialRevocation: revoked })
