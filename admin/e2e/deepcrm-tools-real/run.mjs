#!/usr/bin/env node
// DeepCRM's agent tools against the real stack
// (docs/plans/2026-09-28-deepcrm-agent-tools/waves-and-verification.md →
// "Browser — test:e2e:deepcrm-tools-real", cases 47–49): the real API with its
// embedded worker, the real admin and a real, migrated database. The fixture
// suite (`../deepcrm-tools/run.mjs`) walks every state over a stubbed client;
// this one proves the same screens are wired to the server they will meet.
//
// - 47 the Access tab's real reads and writes: a projected team, an owner's
//   group switches saved as one batch grant and the agent PUT, the grants
//   landing as policy keys and fingerprinted `ToolGrant`s, the batch route's
//   audit row, and every row's `enabled` equal to what the worker's own
//   toolset exposes for a run in the team;
// - 48 the app page over real rows: not the team's CRM, chosen but not set up
//   on this Nessie (and the sync route refusing `DEEP_CRM_UNAVAILABLE`), then
//   — the API restarted with a DeepCRM app key and a UOA signer — ready, needs
//   re-authorising, unreachable and not synced, and Refresh refused 401
//   for a session without a UOA sign-in;
// - 49 an approval parked by the worker's own dispatch and suspension, with
//   DeepCRM's answer injected at `DeepCrmRunOptions.callTool` (`worker.mjs`),
//   posted in the room, and the real resolve route refusing a press from a
//   session DeepCRM could not sign as.
//
// What it cannot do: press Approve and watch the continuation run. That needs
// a session carrying a UOA sign-in, which only UOA mints, and a continuation
// signed through UOA to DeepCRM — the production proof's job (T47, cases
// 51–55 in docs/testing/deepcrm-agent-tools.md). Two assertions need admin or
// worker changes this branch does not carry and run last, named; the run says
// which, and `DEEPCRM_TOOLS_SKIP_PENDING=1` leaves them out.
//
// It owns its servers and never adopts one already listening: run it on ports
// of its own (`NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT`) with a migrated
// `DATABASE_URL`, on a database no other run is using. Shots land under
// e2e/screenshots/deepcrm-tools-real/.
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { PrismaClient } from '@prisma/client'
import pg from 'pg'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import { chooseDeepCrm, prepareTeam, projectTeam, seedPerson, setSyncState, UOA } from './seed.mjs'
import { parkOnApproval, personRun, workerToolset } from './worker.mjs'

const fromRepo = (path) => import(pathToFileURL(resolve(REPO_ROOT, path)).href)
const {
  fingerprintMcpToolDescriptor, isCurrentAllowedMcpToolGrant, mcpToolDescriptorAnnotationsFromMetadata,
} = await fromRepo('packages/mcp-manage/dist/index.js')
const { PgRealtimeTransport } = await fromRepo('packages/runtime/dist/index.js')

const SHOTS = resolve(REPO_ROOT, 'e2e', 'screenshots', 'deepcrm-tools-real')
const DESKTOP = { locale: 'en-GB', viewport: { height: 800, width: 1280 } }
const PHONE = { hasTouch: true, isMobile: true, locale: 'en-GB', viewport: { height: 844, width: 390 } }
const skipPending = process.env.DEEPCRM_TOOLS_SKIP_PENDING === '1'
const pending = []

// A Nessie without DeepCRM or UOA first: whatever the shell holds, this API
// has no DeepCRM app key and no UOA signer. The second boot adds both.
const SIGNER_ENV = ['DEEPCRM_MCP_APP_KEY', 'UOA_BASE_URL', 'UOA_CLIENT_SECRET', 'UOA_CONFIG_JWT_KID',
  'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CONFIG_URL', 'UOA_DOMAIN']
for (const name of SIGNER_ENV) delete process.env[name]
// The embedded worker's six-hourly sweep would sign as the sync identity over the network; keep it asleep.
process.env.NESSIE_DEEPCRM_TOOLS_SYNC_INTERVAL_MS = String(30 * 24 * 60 * 60 * 1000)
// The admin runs on this run's own port, which local mode's built-in origins do not name; a 401's
// session renewal (`/api/auth/refresh`) is refused from an origin the API does not know.
process.env.NESSIE_ADMIN_ORIGIN = ADMIN_URL

const request = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    method,
  })
  const text = await response.text()
  return { body: text ? JSON.parse(text) : null, status: response.status }
}
const read = async (path, token) => {
  const answer = await request(path, { token })
  assert.equal(answer.status, 200, `GET ${path} → ${answer.status} ${JSON.stringify(answer.body).slice(0, 300)}`)
  return answer.body.data
}

const crmOf = async (token) => (await read('/api/integrations/products', token))
  .find((product) => product.slug === 'deep-crm')?.crm

/**
 * The owner's browser: signed in the way a person is (the dev sign-in sets
 * the refresh cookie) and switched into the team, so a 401 renews the session
 * and retries exactly as it does for a real person before its refusal shows.
 */
const signInBrowser = async (browser, scope) => {
  const context = await browser.newContext(DESKTOP)
  const page = await context.newPage()
  await page.goto(`${ADMIN_URL}/`, { timeout: 180_000, waitUntil: 'domcontentloaded' })
  const token = await page.evaluate(async (target) => {
    const login = await (await fetch('/api/auth/dev-login', { credentials: 'include' })).json()
    const switched = await fetch('/api/auth/switch-context', {
      body: JSON.stringify(target), credentials: 'include', method: 'POST',
      headers: { authorization: `Bearer ${login.data.token}`, 'content-type': 'application/json' },
    })
    if (!switched.ok) throw new Error(`switch-context ${switched.status}: ${await switched.text()}`)
    return (await switched.json()).data.token
  }, scope)
  await context.addInitScript((value) => { window.localStorage.setItem('nessie.admin.token', value) }, token)
  await page.close()
  return { context, token }
}

const open = async (browser, token, path, options = DESKTOP, shared = null) => {
  const context = shared ?? await browser.newContext(options)
  if (!shared) {
    await context.addInitScript((value) => { window.localStorage.setItem('nessie.admin.token', value) }, token)
  }
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${ADMIN_URL}${path}`, { timeout: 180_000, waitUntil: 'domcontentloaded' })
  return {
    close: async (label) => {
      assert.deepEqual(errors, [], `${label}: no page errors`)
      if (shared) await page.close()
      else await context.close()
    },
    page,
  }
}
const snap = (page, name) => page.screenshot({ fullPage: true, path: resolve(SHOTS, name) })

const heroLine = async (page, state) => {
  const controls = page.locator(`[data-testid="deep-crm-team-controls"][data-state="${state}"]`)
  try {
    await controls.waitFor({ timeout: 60_000 })
  } catch (error) {
    await page.screenshot({ fullPage: true, path: resolve(SHOTS, `failed-hero-${state}.png`) })
    console.error(`the page instead reads: ${(await page.locator('body').innerText()).slice(0, 1500)}`)
    throw error
  }
  return controls
}

/** Retry an assertion that becomes true a moment later, then fail with its own message. */
const eventually = async (check, timeoutMs = 15_000) => {
  const until = Date.now() + timeoutMs
  for (;;) {
    try {
      return await check()
    } catch (error) {
      if (Date.now() > until) throw error
      await new Promise((done) => { setTimeout(done, 250) })
    }
  }
}

/** A pending assertion: recorded rather than thrown, so the run names every one still waiting. */
const expectPending = async (name, check) => {
  if (skipPending) return
  try {
    await check()
    console.log(`ok  pending ${name} now passes`)
  } catch (error) {
    pending.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    console.error(`FAIL pending ${name}`)
  }
}

const url = databaseUrl()
if (!url) throw new Error('DATABASE_URL must point at a migrated database this run may write to')
await mkdir(SHOTS, { recursive: true })
const prisma = new PrismaClient({ datasources: { db: { url } } })
const pool = new pg.Pool({ connectionString: url, max: 2 })
let api = await startApi({ reuseExisting: false })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()

try {
  const seed = await seedTeam(api)
  // Everything DeepCRM says is about the session's team: open the project's team, as the team switcher does.
  const bootstrap = await read('/api/auth/me', seed.token)
  const scope = { organizationId: bootstrap.context.organizationId, projectId: seed.project.id,
    teamId: seed.team.id }
  const owner = await signInBrowser(browser, scope)
  seed.token = owner.token
  const me = await read('/api/auth/me', seed.token)
  assert.equal(me.context.teamId, scope.teamId)
  const ownerId = me.user.id
  const teamName = (await prisma.team.findUniqueOrThrow({ where: { id: scope.teamId } })).name
  await prepareTeam(prisma, { ownerId, teamId: scope.teamId })
  // A shared agent, as a person creates one.
  const created = await request('/api/agents', {
    body: { name: 'Sales Assistant', systemPrompt: 'Works the team’s customer records.' },
    method: 'POST', token: seed.token,
  })
  assert.equal(created.status < 300, true, `the agent: ${JSON.stringify(created.body).slice(0, 300)}`)
  const agent = created.body.data
  // The room case 49's run works in: a public project channel, as a person creates one.
  const room = await request('/api/channels', {
    body: { label: 'deals', projectId: seed.project.id, teamId: seed.team.id, visibility: 'public' },
    method: 'POST', token: seed.token,
  })
  assert.equal(room.status < 300, true, `the room: ${JSON.stringify(room.body).slice(0, 300)}`)
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: room.body.data.id } })
  const threadId = room.body.data.defaultThreadId
  console.log(`seeded: session team ${scope.teamId}, room ${channel.id} in team ${channel.teamId}`)

  // ─── 48, first boot: no DeepCRM app key, no UOA signer ────────────────────
  assert.equal((await crmOf(seed.token)).state, 'not_selected', 'a team that has not chosen DeepCRM')
  {
    const { close, page } = await open(browser, seed.token, '/admin/apps/deep-crm')
    const controls = await heroLine(page, 'not_selected')
    await controls.getByRole('link', { name: 'Choose DeepCRM in Clients › CRM settings' }).waitFor()
    await snap(page, '48-app-not-selected-1280.png')
    await close('app not selected')
  }
  await chooseDeepCrm(prisma, scope)
  const unconfigured = await crmOf(seed.token)
  assert.deepEqual([unconfigured.state, unconfigured.health.reason], ['unavailable', 'not_configured'])
  const refused = await request('/api/integrations/products/deep-crm/sync', {
    body: { adoptIdentity: true }, method: 'POST', token: seed.token,
  })
  assert.equal(refused.status, 503)
  assert.equal(refused.body.error.code, 'DEEP_CRM_UNAVAILABLE')
  assert.equal(refused.body.error.details.reason, 'not_configured', 'the sync route names the remedy')
  {
    const { close, page } = await open(browser, seed.token, '/admin/apps/deep-crm')
    const controls = await heroLine(page, 'unavailable')
    await controls.getByText('Not set up on this Nessie.', { exact: true }).waitFor()
    assert.equal(await controls.getByTestId('deep-crm-team-control').count(), 0, 'an operator’s job: no button')
    await snap(page, '48-app-not-configured-1280.png')
    await close('app not configured')
  }
  console.log('ok  48 first boot: not selected, not configured, sync refused DEEP_CRM_UNAVAILABLE')

  // ─── 47: the Access tab's real reads and writes ───────────────────────────
  const projected = await projectTeam(prisma, { ...scope, ownerId })
  assert.deepEqual([projected.result.toolCount, projected.result.explicitCount], [75, 28])
  const rows = await prisma.toolRegistryEntry.findMany({ where: { mcpInstanceId: projected.instanceId } })
  const nameOf = (row) => row.transportConfig.toolName ?? row.toolId.slice(row.toolId.lastIndexOf(':') + 1)
  const byName = new Map(rows.map((row) => [nameOf(row), row]))
  const idsOf = (...names) => names.map((name) => byName.get(name).id)
  const before = await read(`/api/integrations/products/deep-crm/agent-tools?agentId=${agent.id}`, seed.token)
  assert.deepEqual(before.teams.map((team) => team.teamId), [scope.teamId], 'the owner reads the team’s DeepCRM')
  {
    const { close, page } = await open(browser, seed.token, `/admin/agents/${agent.id}?tab=access`)
    const section = page.locator(`#agent-tool-deep-crm-${scope.teamId}`)
    const header = section.getByRole('button', { name: /^DeepCRM/ }).first()
    await header.waitFor({ timeout: 60_000 })
    assert.match(await header.innerText(), /47\/75 enabled/, 'every standard tool on, every explicit one off')
    await header.click()
    const groupSwitch = (label) => page.getByRole('button', { name: new RegExp(`^${label}, `) })
      .locator('xpath=..').getByRole('switch')
    assert.equal(await groupSwitch('Records').getAttribute('aria-checked'), 'mixed')
    await snap(page, '47-access-open-1280.png')
    // Records and Search, quality and merge on (three explicit rows); Links off (three standard rows).
    await groupSwitch('Records').click()
    await groupSwitch('Search, quality and merge').click()
    await groupSwitch('Links').click()
    assert.match(await header.innerText(), /47\/75 enabled/)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByRole('button', { name: 'Save changes' }).and(page.locator(':disabled')).waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await header.waitFor({ timeout: 60_000 })
    assert.match(await header.innerText(), /47\/75 enabled/, 'the saved verdict, read back from the server')
    await header.click()
    assert.equal(await groupSwitch('Records').getAttribute('aria-checked'), 'true')
    assert.equal(await groupSwitch('Links').getAttribute('aria-checked'), 'false')
    await snap(page, '47-access-saved-1280.png')
    await close('access tab')
  }
  const explicit = idsOf('crm_record_delete', 'crm_merge_records', 'crm_unmerge')
  const links = idsOf('crm_link', 'crm_unlink', 'crm_links_list')
  const saved = await prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })
  for (const id of explicit) assert.equal(saved.toolPolicy[id], true, 'an explicit grant is a policy key')
  for (const id of links) assert.equal(saved.toolPolicy[id], false, 'a standard row switched off')
  const grants = await prisma.toolGrant.findMany({ where: { agentId: agent.id, toolId: { in: explicit } } })
  assert.equal(grants.length, 3)
  for (const grant of grants) {
    const row = rows.find((candidate) => candidate.id === grant.toolId)
    const fingerprint = fingerprintMcpToolDescriptor({
      annotations: mcpToolDescriptorAnnotationsFromMetadata(row.metadata), description: row.description,
      inputSchema: row.inputSchema, name: nameOf(row), outputSchema: row.outputSchema,
    })
    assert.equal(isCurrentAllowedMcpToolGrant(grant, fingerprint), true, `${nameOf(row)}: a current fingerprinted grant`)
  }
  const audit = await prisma.auditLog.findMany({
    where: { action: 'agent.tool_policy.batch_set', organizationId: scope.organizationId, resourceId: agent.id },
  })
  assert.equal(audit.length, 1, 'one audit row for the batch')
  assert.deepEqual(new Set(audit[0].metadata.entries.map((entry) => entry.toolRegistryEntryId)), new Set(explicit))

  // `enabled` on the page is what the worker exposes to a run in the team.
  const tools = await read(`/api/integrations/products/deep-crm/agent-tools?agentId=${agent.id}`, seed.token)
  const pageEnabled = new Set(tools.teams[0].groups.flatMap((group) => group.tools)
    .filter((tool) => tool.enabled).map((tool) => tool.registryEntryId))
  const { toolset } = await workerToolset(prisma, {
    actorContext: personRun({ ...scope, channelId: channel.id }, ownerId), agentId: agent.id,
    channelId: channel.id, organizationId: scope.organizationId, toolPolicy: saved.toolPolicy,
  })
  const workerExposed = new Set(toolset.entries
    .filter((entry) => entry.instanceId === projected.instanceId && entry.deepCrm?.role === 'tool')
    .map((entry) => entry.registryEntryId))
  assert.equal(pageEnabled.size, 47)
  assert.deepEqual([...workerExposed].sort(), [...pageEnabled].sort(), 'the page and the worker agree on every row')
  {
    const { close, page } = await open(browser, seed.token, `/admin/agents/${agent.id}?tab=access#agent-tool-deep-crm`,
      PHONE)
    await page.locator(`#deep-crm-${scope.teamId}-header[aria-expanded="true"]`).waitFor({ timeout: 60_000 })
    await page.screenshot({ path: resolve(SHOTS, '47-access-arrival-390.png') })
    await close('access arrival on a phone')
  }
  console.log('ok  47 group grants saved as policy keys and fingerprinted grants; audit; page = worker')

  // ─── 49: an approval the worker parks, and the real resolve route ─────────
  // In the first boot: a local session in an API that holds a UOA signer reads every agent message
  // through live UOA entitlements it cannot reach, so the room would withhold the card from it.
  const ondrej = await seedPerson(prisma, scope, 'Ondrej')
  // The agent works in the room: bound to it, so what it read as itself is the room's to see.
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: ondrej.id } })
  const realtime = new PgRealtimeTransport(pool, url)
  const parked = await parkOnApproval(prisma, realtime, {
    actorContext: personRun({ ...scope, channelId: channel.id }, ondrej.id),
    agentId: agent.id, args: { id: 'rec_e2e_1' }, channelId: channel.id,
    message: 'Approve deleting Anna Novak (rec_e2e_1)? Requires admin.',
    organizationId: scope.organizationId, projectId: channel.projectId, threadId, toolPolicy: saved.toolPolicy,
  })
  // The one DeepCRM call: the row's own tool name and frozen arguments, over the stateless transport, signed as Ondrej.
  assert.equal(parked.sent.length, 1)
  assert.equal(parked.sent[0].toolName, 'crm_record_delete')
  assert.deepEqual(parked.sent[0].args, { id: 'rec_e2e_1' })
  assert.equal(parked.sent[0].transport.statelessMcp, true)
  assert.equal(parked.signer.calls[0].identity.subject, `uoa-${ondrej.id}`)
  assert.deepEqual(parked.signer.calls[0].provenance,
    { agentId: agent.id, runId: parked.runId, toolCallId: parked.toolCallId })
  const approval = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: parked.approvalId } })
  assert.equal(approval.action, 'deepcrm.tool.continue')
  assert.equal(approval.status, 'pending')
  assert.equal(approval.requiredApproverUserId, null, 'an approval is a team admin’s, not one person’s')
  assert.equal(approval.context.deepCrm.kind, 'approval')
  assert.equal(approval.context.deepCrm.requesterUserId, ondrej.id)
  assert.equal(approval.resumeState.deepCrm.requestState, 'sealed-by-deepcrm-e2e', 'DeepCRM’s state, echoed')
  assert.deepEqual([approval.resumeState.deepCrm.externalOrgId, approval.resumeState.deepCrm.externalTeamId],
    [UOA.organizationId, UOA.teamId])
  const waitHours = (approval.expiresAt.getTime() - approval.createdAt.getTime()) / 3_600_000
  assert.ok(waitHours > 22.9 && waitHours <= 23.01, `inside DeepCRM's own TTL (${waitHours} h)`)
  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: parked.runId } })).status, 'waiting_approval')
  const card = await prisma.message.findFirstOrThrow({
    where: { threadId, metadata: { path: ['approvalGate', 'approvalId'], equals: parked.approvalId } },
  })

  // A press from a session DeepCRM could not sign as is refused by the real route, and nothing resumes.
  const press = await request(`/api/approvals/${parked.approvalId}/resolve`, {
    body: { resolution: 'approved' }, method: 'POST', token: seed.token,
  })
  assert.equal(press.status, 401)
  assert.equal(press.body.error.code, 'DEEPCRM_SIGN_IN_REQUIRED')
  assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: parked.approvalId } })).status,
    'pending')
  const continuations = await prisma.$queryRaw`SELECT count(*)::int AS n FROM queue_jobs
    WHERE payload->'deepCrmContinuation'->>'approvalId' = ${parked.approvalId}`
  assert.equal(continuations[0].n, 0, 'no continuation was queued')

  const { close, page } = await open(browser, seed.token, `/channels/${channel.id}`)
  const gate = page.getByTestId('approval-gate').last()
  try {
    await gate.waitFor({ timeout: 60_000 })
  } catch (error) {
    await page.screenshot({ fullPage: true, path: resolve(SHOTS, 'failed-card.png') })
    console.error(`the room reads: ${(await page.locator('body').innerText()).slice(0, 1500)} at ${page.url()}`)
    throw error
  }
  await gate.scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(SHOTS, '49-approval-card-1280.png') })
  console.log('ok  49 the worker parked on DeepCRM’s approval; the card is in the room; the press is refused 401')

  // Pending (wave 2D): the worker's suspension stamps its card `tool.invoke`,
  // so the admin draws the generic card rather than DeepCRM's.
  await expectPending('49 the card is DeepCRM’s', async () => {
    assert.equal(card.metadata.approvalGate.action, 'deepcrm.tool.continue', 'the card carries the row’s action')
    const deepCrmCard = gate.locator('[data-deep-crm-kind="approval"]')
    await eventually(async () => assert.equal(await deepCrmCard.count(), 1, 'DeepCRM’s rows on the card'))
    await gate.getByText(`Sign in with UnlikeOtherAI in ${teamName} to answer this.`, { exact: true }).waitFor()
    assert.equal(await gate.getByTestId('deep-crm-approval-approve').isDisabled(), true)
  })
  await close('approval card')
  await realtime.close()

  // ─── 48, second boot: a DeepCRM app key and a UOA signer ──────────────────
  await stopProcess(api)
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048, privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  })
  Object.assign(process.env, {
    // Every address is RFC 2606 `.invalid`: nothing here can reach UOA or DeepCRM.
    DEEPCRM_MCP_APP_KEY: `dck_${randomBytes(24).toString('base64url')}`,
    UOA_BASE_URL: 'https://uoa.deepcrm-e2e.invalid',
    UOA_CLIENT_SECRET: randomBytes(24).toString('hex'),
    UOA_CONFIG_JWT_KID: 'deepcrm-e2e',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
    UOA_CONFIG_URL: 'https://nessie.deepcrm-e2e.invalid/uoa-config.json',
    UOA_DOMAIN: 'nessie.deepcrm-e2e.invalid',
  })
  api = await startApi({ reuseExisting: false })
  // Only the API's process holds them: the worker code this process runs for case 49 must not
  // think UOA is configured and ask it for live entitlements over the network.
  for (const name of SIGNER_ENV) delete process.env[name]
  // The owner's session in the team outlives the restart. (A fresh switch into a UOA-linked team
  // now asks for a UOA sign-in, which is the point: this session has none.)
  const token = seed.token
  assert.equal((await read('/api/auth/me', token)).context.teamId, scope.teamId)
  const initial = await setSyncState(prisma, scope, 'ok')
  const STATES = [
    ['ready', 'ok', /^On for .+ 75 tools in 8 groups · synced .+$/u],
    ['needs_reauthorization', 'needs_reauthorization', /^Needs attention\. The list has not been refreshed since /u],
    ['unavailable', 'unavailable', /^DeepCRM could not be reached\. The last try was /u],
    ['not_synced', 'unsynced', /^DeepCRM is .+'s CRM, but its tools have not been read yet\.$/u],
  ]
  for (const [state, change, line] of STATES) {
    await setSyncState(prisma, scope, change)
    assert.equal((await crmOf(token)).state, state, `the products list says ${state}`)
    const { close, page } = await open(browser, token, '/admin/apps/deep-crm', DESKTOP, owner.context)
    const controls = await heroLine(page, state)
    assert.match(await controls.locator('p').first().innerText(), line, `${state}: the line`)
    if (state === 'ready') {
      // Refresh signs as the presser. This session has no UOA sign-in, so the route refuses it and
      // names the remedy. (Only asked of the route here: in the browser a 401 first renews the
      // session, which a local session in a UOA-linked team cannot do — a state production never
      // reaches, since switching into such a team takes a UOA sign-in. The fixture suite shows the
      // refusal's words on the page.)
      const direct = await request('/api/integrations/products/deep-crm/sync', { body: {}, method: 'POST', token })
      assert.deepEqual([direct.status, direct.body.error?.code], [401, 'DEEPCRM_SIGN_IN_REQUIRED'],
        `the sync route: ${JSON.stringify(direct.body).slice(0, 300)}`)
      assert.equal((await crmOf(token)).state, 'ready', 'a refused Refresh leaves the projection as it was')
    }
    await snap(page, `48-app-${state.replaceAll('_', '-')}-1280.png`)
    await close(`app ${state}`)
  }
  await setSyncState(prisma, scope, { restore: initial })
  assert.equal(teamName.length > 0, true)
  console.log('ok  48 second boot: ready, needs re-authorising, unreachable, not synced; Refresh refused 401')

} finally {
  await browser.close()
  await stopProcess(admin)
  await stopProcess(api)
  await prisma.$disconnect()
  await pool.end()
}
if (pending.length > 0) throw new Error(`still pending a worker or admin change:\n- ${pending.join('\n- ')}`)
console.log(`DeepCRM real-stack check passed; screenshots: ${SHOTS}`)
