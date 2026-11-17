// The secure-entry canary proof, real stack
// (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md → "Proof").
//
// The API with its embedded worker and the admin, started fresh on their own
// ports; a content-keyed mock model that keeps every request body; four https
// canary pages; and a Chrome the suite owns, which the cloud-browser stack
// drives in place of Browserbase (`NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT`,
// local mode only). On each page the scripted agent asks for the password, the
// person types `Canary-<uuid>` on the real card in the real admin and presses
// Send, and the continuation enters it by fill id and observes the page. Then:
// the canary is absent from every mock-model request body, every text and JSON
// column of every table, every realtime frame the page received, and the API's
// and the worker's output — and present in the page.
//
// The person answers after the parked run's browser lifetime has ended: the
// suite releases that browser as the reaper would before pressing, so the
// continuation reopens it and its tabs (the "lifetime ended" branch of the
// chapter's flow). Run it manually, on its own database and ports:
//   pnpm exec turbo run build --filter=@nessie/worker "--filter=@nessie/admin^..." --concurrency=1
//   DATABASE_URL=… NAV_E2E_API_PORT=5620 NAV_E2E_ADMIN_PORT=5621 \
//   CHROMIUM_PATH=… pnpm --filter @nessie/admin test:e2e:secure-entry
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { buildNessieResourcePath, detectSecrets, redactDetectedSecrets } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { ADMIN_URL, REPO_ROOT, chromiumPath, databaseUrl } from '../navigation/lib/config.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { assertFreshServersAvailable, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { readPage, startChrome } from './chrome.mjs'
import { startFixturePages } from './fixture-pages.mjs'
import { startMockModel } from './mock-model.mjs'

const PAGES = ['plain', 'show', 'mirror', 'get']
const LIVE = ['allocating', 'active', 'releasing']
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms) })
const packageDist = (name) => import(pathToFileURL(resolve(REPO_ROOT, 'packages', name, 'dist', 'index.js')).href)

const waitFor = async (read, label, timeoutMs = 120_000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await sleep(250)
  }
  throw new Error(`Timed out waiting for ${label}.`)
}

/** Initial render diagnostics only; stop listening before any canary is entered. */
const watchRenderDiagnostics = (viewer) => {
  let remaining = 24
  let failRender
  const failed = new Promise((_, reject) => { failRender = reject })
  void failed.catch(() => undefined)
  const report = (kind, message) => {
    if (remaining-- <= 0) return
    console.error(`[secure-entry render] ${kind}: ${redactDetectedSecrets(message).slice(0, 2000)}`)
  }
  const onConsole = (message) => {
    if (['error', 'warning'].includes(message.type())) report(message.type(), message.text())
  }
  const onError = (error) => {
    report('pageerror', error.stack ?? error.message)
    failRender(new Error('The initial app render raised a page error; see the bounded diagnostics.'))
  }
  const onFailed = (request) => {
    const url = new URL(request.url())
    report('requestfailed', `${request.method()} ${url.origin}${url.pathname}: ${request.failure()?.errorText ?? ''}`)
    if (request.resourceType() === 'script') {
      failRender(new Error('An initial app script failed to load; see the bounded diagnostics.'))
    }
  }
  viewer.on('console', onConsole)
  viewer.on('pageerror', onError)
  viewer.on('requestfailed', onFailed)
  return {
    failed,
    stop: () => {
      viewer.off('console', onConsole)
      viewer.off('pageerror', onError)
      viewer.off('requestfailed', onFailed)
    },
  }
}

/** Every text and JSON column holding any needle: the generic scan; only `bytea` (the sealed value) is outside it. */
const columnsHolding = async (prisma, needles) => {
  const columns = await prisma.$queryRawUnsafe(`
    SELECT c.table_name, c.column_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      AND c.data_type IN ('text', 'character varying', 'character', 'json', 'jsonb', 'ARRAY')`)
  const patterns = needles.map((needle) => `%${needle}%`)
  const found = []
  for (const { column_name: column, table_name: table } of columns) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT count(*)::int AS count FROM "${table}" WHERE "${column}"::text LIKE ANY($1::text[])`, patterns,
    )
    if (rows[0]?.count > 0) found.push(`${table}.${column}`)
  }
  return found
}

/** The private agent, its browser granted, and the test Chrome connected as the organisation's Browserbase account. */
const seedAgent = async ({ prisma, token }) => {
  const me = await call('/api/auth/me', { token })
  const agent = await call('/api/agents', {
    body: { name: 'Secure Entry Agent', role: 'browser tester', visibility: 'private' }, method: 'POST', token,
  })
  const tools = await call('/api/mcp/tools', { token })
  const browserTool = tools.find((tool) => tool.toolId === 'browser_open')
  if (!browserTool) throw new Error('browser_open was not registered')
  await call(`/api/mcp/tools/${browserTool.id}/policy-targets/${agent.id}`, { body: { enabled: true }, method: 'PATCH', token })
  const [browserCloud, mcpManage, config] = await Promise.all(['browser-cloud', 'mcp-manage', 'config'].map(packageDist))
  const loaded = config.loadConfig()
  const ring = config.resolveEncryptionKeyRing(loaded, loaded.auth.secret)
  // Persisted the way Settings persists a connection, minus the provider probe
  // the test endpoint has no use for.
  await prisma.$transaction((tx) => browserCloud.persistCloudBrowserConnection({
    prisma: tx,
    storeSecret: (apiKey) => mcpManage.createPgSecretStore(tx, ring, {
      purpose: 'browser.connection', refPrefix: 'secret_browserbase_',
    }).put({ accessToken: apiKey }),
  }, {
    actingUserId: me.user.id, apiKey: 'test-cdp-key', organizationId: me.context.organizationId,
    scope: 'organization', teamId: null, userId: null,
  }))
  // The private agent's home: its one-person DM with its owner, the private home
  // a personal browser opens in.
  const home = await prisma.channel.findFirstOrThrow({
    select: { id: true },
    where: {
      agentBindings: { some: { agentId: agent.id, principalUserId: null } },
      members: { some: { userId: me.user.id } },
      type: 'dm',
    },
  })
  const homeThread = await prisma.thread.findFirstOrThrow({ select: { id: true }, where: { channelId: home.id } })
  const browserDeps = {
    encryptionSecret: ring,
    prisma,
    resolveSecret: async () => 'test-cdp-key',
    ...browserCloud.localCdpProviderFromEnv({ env: process.env, mode: 'local' }),
  }
  return { agent, browserCloud, browserDeps, homeChannelId: home.id, homeThreadId: homeThread.id }
}

/**
 * `Canary-<uuid>`, drawn until the structural secret scanner — which every
 * tool result passes through, and which matches about half of them on entropy
 * alone — does not match it, so the scrub is the only thing being measured.
 */
const newCanary = () => {
  for (;;) {
    const value = `Canary-${randomUUID()}`
    if (detectSecrets(value).length === 0 && detectSecrets(`You typed: ${value}`).length === 0) return value
  }
}

/** One page: ask, release the parked browser, press Send on the real card, wait for the continuation. */
const runPage = async (input) => {
  const { browserCloud, browserDeps, homeChannelId, homeThreadId, origins, page, prisma, token, viewer } = input
  const canary = newCanary()
  const host = new URL(origins.localhost).host
  const sentAt = new Date()
  await call(`/api/threads/${homeThreadId}/messages`, {
    body: { content: `secure-entry ${page} ${origins.localhost}/${page} other=${origins.loopback}` }, method: 'POST', token,
  })
  const card = await waitFor(() => prisma.agentCard.findFirst({
    where: { createdAt: { gte: sentAt }, status: 'open', threadId: homeThreadId, waitRunId: { not: null } },
  }), `the ${page} password card`)
  const parked = await prisma.cloudBrowserSession.findFirst({ where: { runId: card.waitRunId, status: { in: LIVE } } })
  if (parked) await browserCloud.releaseCloudBrowserSession(browserDeps, { releasedBy: 'reaper', sessionId: parked.id })

  const conversationPath = buildNessieResourcePath({ kind: 'conversation', channelId: homeChannelId, id: homeThreadId })
  await viewer.goto(`${ADMIN_URL}${conversationPath}`, { timeout: 180_000, waitUntil: 'domcontentloaded' })
  const shown = viewer.getByTestId('agent-card').filter({ hasText: `Password for ${host}` }).last()
  const field = shown.getByLabel('Fixture password')
  try {
    await field.waitFor({ state: 'visible', timeout: 120_000 })
  } catch (error) {
    const folder = process.env.SECURE_ENTRY_E2E_SCREENSHOT_DIRECTORY
    if (folder) {
      await mkdir(folder, { recursive: true })
      await viewer.screenshot({ path: join(folder, `${page}-before-entry-failure.png`), fullPage: true })
        .catch(() => undefined)
    }
    const visible = await viewer.locator('body').innerText().catch(() => '')
    console.error(`[secure-entry before-entry] ${page}: ${redactDetectedSecrets(visible).slice(0, 6000)}`)
    throw error
  }
  await field.fill(canary)
  await shown.getByTestId('agent-card-action-send').click()
  await waitFor(() => prisma.agentCard.findFirst({ where: { id: card.id, status: 'resolved' } }), `the ${page} press`)
  const continuation = await waitFor(() => prisma.run.findFirst({
    where: { continuationOfRunId: card.waitRunId, status: { in: ['completed', 'failed', 'cancelled'] } },
  }), `the ${page} continuation`, 180_000)
  return { canary, card, continuation }
}

/** The real, authenticated CFO Access surface, before any credential entry. */
const verifyCfoAccess = async ({ prisma, token, viewer }) => {
  const me = await call('/api/auth/me', { token })
  await call('/api/agents', { token })
  const cfo = await prisma.agent.findFirstOrThrow({
    select: { id: true }, where: { organizationId: me.context.organizationId, systemSlug: 'cfo' },
  })
  const path = buildNessieResourcePath({ kind: 'agent', id: cfo.id })
  await viewer.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
  await viewer.getByRole('tab', { name: 'Advanced', exact: true }).click()
  await viewer.getByTestId('agent-advanced-access').click()
  const access = viewer.getByTestId('agent-tab-access')
  await access.getByRole('heading', { name: 'Tools and apps', exact: true }).waitFor({ state: 'visible' })
  await access.getByRole('link', { name: 'Open Computers', exact: true }).waitFor({ state: 'visible' })
  await access.getByRole('link', { name: 'Open Apps', exact: true }).waitFor({ state: 'visible' })
  const browserGrant = access.getByRole('switch', { name: 'Browser', exact: true })
  await browserGrant.waitFor({ state: 'visible' })
  if (!await browserGrant.isEnabled()) throw new Error('The ordinary CFO browser grant is not editable')
  if (await access.getByRole('heading', { name: 'Money', exact: true }).count() > 0) {
    throw new Error('The CFO Access view still has the removed Money boundary section')
  }
  const folder = process.env.SECURE_ENTRY_E2E_SCREENSHOT_DIRECTORY
  if (folder) {
    await mkdir(folder, { recursive: true })
    await viewer.screenshot({ path: join(folder, 'cfo-access.png'), fullPage: true })
    await browserGrant.scrollIntoViewIfNeeded()
    await viewer.screenshot({ path: join(folder, 'cfo-access-grants.png'), fullPage: true })
  }
  console.log('[secure-entry e2e] CFO Access: ordinary tools/computer doorways and editable browser grant, no Money section')
}

/** What the page holds, read by the suite over its own CDP connection — never through the product. */
const pageHolds = async ({ chrome, origins, page, pages }, canary) => {
  const at = (path, expression) => readPage(chrome.endpoint, `${origins.localhost}/${path}`, expression)
  if (page === 'get') {
    return pages.requests().some((line) => line.startsWith('GET /landing?') && line.includes(canary))
      && (await at('landing', 'location.href')).includes(canary)
  }
  if (page === 'mirror') return (await at('mirror', "document.getElementById('mirror').textContent")) === `You typed: ${canary}`
  if (page === 'show') {
    return (await at('show', "document.getElementById('password').type")) === 'text'
      && (await at('show', "document.getElementById('password').value")) === canary
  }
  return (await at('plain', "document.getElementById('password').value")) === canary
    && (await at('plain', "document.getElementById('username').value")) === ''
}

const main = async () => {
  if (!databaseUrl()) throw new Error('Set DATABASE_URL to a freshly migrated database of this suite\'s own.')
  if (!chromiumPath()) throw new Error('Set CHROMIUM_PATH to a Chrome binary.')
  process.env.NESSIE_AUTH_SECRET ??= 'secure-entry-e2e-secret-secure-entry-e2e-secret'
  process.env.NESSIE_DB_URL ??= databaseUrl()
  process.env.NESSIE_MODEL_API_KEY ??= 'mock-token'
  process.env.NESSIE_MODEL_PROVIDER ??= 'openai'
  process.env.OPENAI_API_KEY ??= 'mock-token'
  await assertFreshServersAvailable()

  const failures = []
  const fixtures = { chrome: null, model: null, pages: null }
  let apiServer = null
  let adminServer = null
  let browser = null
  const prisma = new PrismaClient()
  try {
    fixtures.pages = await startFixturePages()
    fixtures.chrome = await startChrome()
    fixtures.model = await startMockModel()
    process.env.NESSIE_MODEL_BASE_URL = `${fixtures.model.url}/v1`
    process.env.NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT = fixtures.chrome.endpoint
    apiServer = await startApi({ reuseExisting: false })
    adminServer = await startAdmin({ reuseExisting: false })
    const seeded = await seedTeam(apiServer)
    const agent = await seedAgent({ prisma, token: seeded.token })

    browser = withShellBoot(await chromium.launch({ executablePath: chromiumPath(), headless: true }))
    const context = await browser.newContext({ locale: 'en-GB', viewport: { height: 900, width: 1280 } })
    await context.addInitScript(([key, value]) => { window.localStorage.setItem(key, value) }, ['nessie.admin.token', seeded.token])
    const viewer = await context.newPage()
    viewer.setDefaultTimeout(60_000)
    const frames = []
    viewer.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => frames.push(String(payload))))
    // A fresh Vite server compiles the admin on its first page load, which can
    // take minutes on a busy machine; pay for it once, before any card waits.
    const renderDiagnostics = watchRenderDiagnostics(viewer)
    try {
      const conversationPath = buildNessieResourcePath({
        kind: 'conversation', channelId: agent.homeChannelId, id: agent.homeThreadId,
      })
      await viewer.goto(`${ADMIN_URL}${conversationPath}`, { timeout: 600_000, waitUntil: 'domcontentloaded' })
      await Promise.race([
        viewer.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, {
          timeout: 600_000,
        }),
        renderDiagnostics.failed,
      ])
    } catch (error) {
      const folder = process.env.SECURE_ENTRY_E2E_SCREENSHOT_DIRECTORY
      if (folder) {
        await mkdir(folder, { recursive: true })
        await viewer.screenshot({ path: join(folder, 'initial-render-failure.png'), fullPage: true }).catch(() => undefined)
      }
      throw error
    } finally {
      renderDiagnostics.stop()
    }

    const ran = []
    await verifyCfoAccess({ prisma, token: seeded.token, viewer })
    for (const page of PAGES) {
      const result = await runPage({
        ...agent, origins: fixtures.pages.origins, page, prisma, token: seeded.token, viewer,
      })
      const held = await pageHolds({
        chrome: fixtures.chrome, origins: fixtures.pages.origins, page, pages: fixtures.pages,
      }, result.canary)
      if (result.continuation.status !== 'completed') failures.push(`${page}: the continuation ended ${result.continuation.status}`)
      if (!held) failures.push(`${page}: the page does not hold the canary`)
      ran.push({ ...result, held, page })
      console.log(`[secure-entry e2e] ${page}: continuation ${result.continuation.status}`)
    }

    // The flow happened as scripted: four entries, and both refusals on the plain page.
    const bodies = fixtures.model.bodies()
    const said = (text) => bodies.some((body) => body.raw.includes(text))
    const host = new URL(fixtures.pages.origins.localhost).host
    if (!said(`Entered into the password field on ${host}.`)) failures.push('no entry was reported to the model')
    if (!said('Only a password field takes a secure entry')) failures.push('plain: the text-input refusal never came back')
    if (!said(`This tab is on ${new URL(fixtures.pages.origins.loopback).host}, not ${host}`)) {
      failures.push('plain: the other-origin refusal never came back')
    }

    // Absent from everything a model, a log, a frame or a table holds.
    const output = `${apiServer.output()}\n${adminServer.output()}`
    for (const { canary, held, page } of ran) {
      const requests = bodies.filter((body) => body.raw.includes(canary)).length
      if (requests > 0) failures.push(`${page}: the canary is in ${requests} mock-model request bodies`)
      const inFrames = frames.filter((frame) => frame.includes(canary)).length
      if (inFrames > 0) failures.push(`${page}: the canary is in ${inFrames} realtime frames`)
      const inOutput = output.includes(canary)
      if (inOutput) failures.push(`${page}: the canary is in the API or worker output`)
      const columns = await columnsHolding(prisma, [canary])
      if (columns.length > 0) failures.push(`${page}: the canary is stored in ${columns.join(', ')}`)
      console.log(`[secure-entry e2e] ${page}: model requests ${requests}, realtime frames ${inFrames}, `
        + `server output ${inOutput ? 1 : 0}, table columns ${columns.length}; in the page: ${held}`)
    }
    console.log(`[secure-entry e2e] scanned ${bodies.length} mock-model requests and ${frames.length} realtime frames`)
  } finally {
    // Evidence for a failing run, kept outside the checkout: what the model was
    // asked, and how the servers ended.
    if (process.env.SECURE_ENTRY_E2E_DUMP && fixtures.model) {
      await writeFile(process.env.SECURE_ENTRY_E2E_DUMP, JSON.stringify({
        bodies: fixtures.model.bodies().map((body) => ({ path: body.path, raw: body.raw.slice(0, 40_000) })),
        failures,
        output: `${apiServer?.output() ?? ''}\n${adminServer?.output() ?? ''}`.slice(-80_000),
      }, null, 1)).catch(() => undefined)
    }
    await browser?.close().catch(() => undefined)
    await stopProcess(adminServer)
    await stopProcess(apiServer)
    await fixtures.chrome?.stop().catch(() => undefined)
    await fixtures.model?.close()
    await fixtures.pages?.close()
    await prisma.$disconnect()
  }
  if (failures.length > 0) {
    console.error(`[secure-entry e2e] FAIL\n- ${failures.join('\n- ')}`)
    process.exitCode = 1
    return
  }
  console.log('[secure-entry e2e] PASS: entered into every page, absent from every model request, table, frame and log')
}

main().catch((error) => {
  console.error('[secure-entry e2e] ERROR', error)
  process.exitCode = 1
})
