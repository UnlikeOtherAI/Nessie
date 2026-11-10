import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { createRequire } from 'node:module'
import { AuthorizedActionContextSchema, AgentRecordSchema } from '@nessie/schemas'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PrismaClient } from '@prisma/client'

// Imports resolve from the checkout so the same harness can run against the
// actual base and final provider implementation. Only the HTTP boundary is a fixture.
const repoRoot = process.env.AGENT_DOCUMENT_NAMES_REPO_ROOT ?? fileURLToPath(new URL('../../../', import.meta.url))
const fromRoot = path => import(pathToFileURL(resolve(repoRoot, path)).href)
const apiRequire = createRequire(resolve(repoRoot, 'api/package.json'))
const { default: pg } = await import(pathToFileURL(apiRequire.resolve('pg')).href)
const { default: Fastify } = await import(pathToFileURL(apiRequire.resolve('fastify')).href)
const { collectStream, createFileService, prepareActorHumanAuthority, createUoaHumanAdmission } =
  await import(pathToFileURL(apiRequire.resolve('@nessie/runtime')).href)
const { ensureCanonicalAgentCore, readCanonicalAgentCore, writeCanonicalAgentCore } =
  await fromRoot('packages/knowledge/src/agent-core-write.ts')
const { updateAgentRecord } = await fromRoot('packages/team-admin/src/agent-update.ts')
const { registerKnowledgeDirectoryRoutes } = await fromRoot('api/src/routes/knowledge-directory.ts')
const { createKnowledgeAccess } = await fromRoot('api/src/routes/knowledge-base-access.ts')
const { registerAgentDocumentRoutes } = await fromRoot('api/src/routes/agent-documents.ts')
const { registerKnowledgeBaseFileRoutes } = await fromRoot('api/src/routes/knowledge-base-files.ts')
const { createNativeKnowledgeProvider } = await fromRoot('packages/knowledge/src/native-provider.ts')
const { installDocumentFixtures, documentListing, agentId, agentSpaceId, agentPageId } =
  await fromRoot('admin/e2e/document-reader/fixtures.mjs')
const { ADMIN_URL } = await fromRoot('admin/e2e/navigation/lib/config.mjs')
const { startAdmin, stopProcess } = await fromRoot('admin/e2e/navigation/lib/servers.mjs')
const { launchBrowser } = await fromRoot('admin/e2e/navigation/lib/browser.mjs')
const output = process.env.AGENT_DOCUMENT_NAMES_EVIDENCE_DIR
if (!output || !process.env.DATABASE_URL) {
  throw new Error('Set DATABASE_URL and an evidence directory outside the checkout')
}
const before = process.env.AGENT_DOCUMENT_NAMES_BASELINE === '1'
const revision = before ? 'before' : 'after'
const expected = before ? 'sales agent' : 'The Sales Guy'
const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim()
const captures = []
const prisma = new PrismaClient()
let organizationId
let ownerId
let wire
let listener
const sockets = new Set()
let server
let browser
try {
  const organization = await prisma.organization.create({ data: { name: `Agent home browser ${randomUUID()}` } })
  organizationId = organization.id
  const project = await prisma.project.create({ data: { name: 'Sales', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Sales', projectId: project.id } })
  const owner = await prisma.user.create({ data: {
    email: `agent-doc-${randomUUID()}@example.test`, displayName: 'Alex Example' } })
  ownerId = owner.id
  await prisma.organizationMember.create({ data: { organizationId, userId: owner.id, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: owner.id } })
  await prisma.agent.create({ data: { id: agentId, name: 'sales agent', organizationId,
    teamId: team.id, ownerUserId: owner.id, projectId: project.id,
    systemPrompt: 'Coordinate research using the shared product and workflow guides.', speakingStyle: '' } })
  await prisma.knowledgeSpace.create({ data: { id: agentSpaceId, name: 'sales agent — Documents',
    organizationId, projectId: project.id, ownerAgentId: agentId, createdBy: agentId,
    teamId: team.id, visibility: 'private', metadata: { agentDocs: true } } })
  await prisma.agent.update({ where: { id: agentId }, data: { name: 'The Sales Guy' } })
  const blobs = new Map()
  const storage = { put: async (key, bytes) => { blobs.set(key, bytes) }, get: async key => blobs.get(key) ?? null,
    delete: async key => { blobs.delete(key) }, putStream: async (key, input) => {
      const bytes = await collectStream(input); blobs.set(key, bytes); return { bytesWritten: bytes.length }
    }, getStream: async key => blobs.has(key) ? Readable.from([blobs.get(key)]) : null }
  const files = createFileService({ prisma, storage, maxUploadBytes: 1_000_000 })
  const provider = createNativeKnowledgeProvider(prisma, {
    readMarkdownAttachment: async (id, org) => (await files.openStream(id, org))?.stream ?? null })
  const attribution = { actorId: agentId, actorType: 'agent', organizationId, agentId }
  const coreInput = { agentId, organizationId, authorId: agentId, authorType: 'agent', uploaderId: null, attribution }
  const initial = await ensureCanonicalAgentCore(prisma, provider, files, coreInput)
  const identity = initial.documents.find(document => document.role === 'identity')
  await prisma.knowledgePage.create({ data: { id: agentPageId, organizationId, projectId: project.id,
    teamId: team.id, spaceId: agentSpaceId, title: 'Agent notes', kind: 'document',
    createdBy: agentId, visibility: 'private', versions: { create: {
      versionNumber: 1, authorId: agentId, authorType: 'agent',
      body: '<h1>Laundry options</h1><p>Synthetic reference notes.</p>' } } } })
  await files.store({ attribution, organizationId, uploaderId: null, knowledgePageId: identity.pageId,
    filename: 'Research reference.txt', mime: 'text/plain', body: Readable.from(['Synthetic research notes']),
    scope: { projectId: project.id, spaceId: agentSpaceId } })
  const personality = initial.documents.find(document => document.role === 'working_rules')
  const lost = await prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: personality.versionId } })
  await files.delete(lost.attachmentId, organizationId, attribution)
  const admission = await prepareActorHumanAuthority(createUoaHumanAdmission(prisma),
    AuthorizedActionContextSchema.parse({
    actor: { actorId: owner.id, actorType: 'user' }, tenant: { organizationId, teamId: team.id },
    actionContext: { requestId: randomUUID(), effectiveUserId: owner.id } }))
  assert.equal(admission.decision.status, 'allowed')
  const actor = admission.actorContext
  const policies = [['knowledge_page', 'read'], ['knowledge_page', 'edit'], ['knowledge_space', 'view']]
  for (const [resourceType, action] of policies) await prisma.policyRule.create({ data: {
    organizationId, scope: 'organization', scopeId: organizationId, resourceType,
    action, effect: 'allow', createdBy: owner.id, bindings: { create: { actorType: 'user', actorId: owner.id } } } })
  wire = Fastify()
  const deps = { prisma, fileService: files, knowledgeProvider: provider, requireActorContext: () => actor,
    isAgentAccessibleToActor: async (_actor, id) => id === agentId }
  registerKnowledgeDirectoryRoutes(wire, deps, createKnowledgeAccess(deps))
  registerAgentDocumentRoutes(wire, deps)
  registerKnowledgeBaseFileRoutes(wire, deps)
  let coreMode = false
  let failRead = false
  let denyRead = false
  let holdRead = false
  let releaseRead
  listener = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await listener.connect()
  await listener.query('LISTEN nessie_realtime')
  listener.on('notification', notice => {
    try {
      const event = JSON.parse(notice.payload ?? '').message
      if (event?.event === 'directory.updated' && [agentId, agentSpaceId].includes(event.data.id)) {
        for (const socket of sockets) socket.send(JSON.stringify(event))
      }
    } catch { /* Non-directory notifications are outside this synthetic transport. */ }
  })
  const home = await provider.getSpace(organizationId, agentSpaceId)
  assert.equal(home.name, `${expected} — Documents`)
  await mkdir(output, { recursive: true })
  server = await startAdmin({ reuseExisting: false })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const currentStyle = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: personality.pageId },
      select: { publishedVersion: { select: { attachmentId: true } } } })
    if (currentStyle.publishedVersion?.attachmentId) {
      // Inject the same isolated, provably-empty source loss for each viewport.
      await files.delete(currentStyle.publishedVersion.attachmentId, organizationId, attribution)
    }
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 1024 })
    const fixture = await installDocumentFixtures(context, { liveUpdates: true })
    await context.routeWebSocket('**/api/**', socket => {
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw))
        if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() }))
      })
    })
    await context.routeWebSocket('**/api/activity*', socket => {
      sockets.add(socket)
      socket.onClose(() => sockets.delete(socket))
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw))
        if (message.type === 'set_subscriptions') socket.send(JSON.stringify({
          type: 'subscribed', scopes: message.scopes, snapshot: { agents: [] } }))
        if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() }))
      })
    })
    const rootHome = { ...fixture.documentFixture.visibleSpace, ...home, spaceId: home.id,
      canRead: true, canWrite: true, canManageAccess: true, projectName: 'Sales' }
    const stamp = '2026-10-26T12:00:00.000Z'
    const agentRecord = AgentRecordSchema.parse({ id: agentId, name: 'The Sales Guy', role: 'Research coordinator',
      status: 'idle', visibility: 'team', ownerUserId: fixture.ids.user,
      agentKind: 'shared', systemManaged: false, todosEnabled: false, lastActivityAt: stamp,
      createdAt: stamp, updatedAt: stamp, channelIds: [fixture.ids.channel], teamId: fixture.ids.team })
    await context.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
      const currentHome = await provider.getSpace(organizationId, agentSpaceId)
      const currentRoot = { ...rootHome, ...currentHome }
      const json = data => route.fulfill({ json: { data } })
      if (path === '/api/knowledge-base/root') return json({
        myDocuments: fixture.documentFixture.visibleSpace, projects: [], shared: [],
        agentHomes: [currentRoot], agentHomesTruncated: false, sharedTruncated: false, sharedWithMeCount: 0,
      })
      if (path === '/api/knowledge-base/spaces') return route.fulfill({ json: {
        data: [fixture.documentFixture.visibleSpace, currentRoot],
        meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 2 } } })
      if (path === `/api/knowledge-base/spaces/${agentSpaceId}`) return json(currentRoot)
      if (path === `/api/agents/${agentId}/docs`) {
        if (!coreMode) return json({ space: { id: currentHome.id, name: currentHome.name, canRead: true } })
        if (holdRead) await new Promise(done => { releaseRead = done })
        if (denyRead) return json({ space: { canRead: false } })
        if (failRead) return route.fulfill({ status: 503,
          json: { error: { code: 'UNAVAILABLE', message: 'Instructions unavailable' } } })
        const response = await wire.inject({ url: path })
        return route.fulfill({ status: response.statusCode, contentType: 'application/json', body: response.body })
      }
      if (path === `/api/agents/${agentId}`) {
        if (route.request().method() === 'PUT') {
          const input = route.request().postDataJSON()
          await writeCanonicalAgentCore(prisma, provider, files, { agentId, organizationId, userId: owner.id,
            actor: { organizationId, userId: owner.id, teamId: team.id, sourceActor: actor },
            attribution: { actorId: owner.id, actorType: 'user', organizationId },
            ...(input.systemPrompt === undefined ? {} : { systemPrompt: input.systemPrompt }),
            ...(input.speakingStyle === undefined ? {} : { speakingStyle: input.speakingStyle }),
            versionIntent: input.instructionsVersion ? 'version' : 'autosave' })
        }
        return json({ ...agentRecord, name: (await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).name })
      }
      if (path === '/api/agents') return json([agentRecord])
      if (path.includes('/model-funding')) return json({ current: null, sharedDefault: null,
        version: null, canRevoke: false, options: [] })
      const dm = { ...fixture.channel, type: 'dm', label: 'Research conversation', slug: null,
        visibility: 'private', scope: undefined, dmUserId: null, isGroupDm: false }
      if (path === '/api/channels') return json([dm])
      if (path === `/api/channels/${fixture.ids.channel}`) {
        return json({ access: 'full', channel: dm, viewerIsMember: true })
      }
      const ownedPageIds = [agentPageId, ...initial.documents.map(document => document.pageId)]
      const envelope = row => ({ ...row, childPageIds: [], sourceRef: `knowledge:${row.id}`,
        visibilityReason: 'private visibility', policyChainTrace: [] })
      if (path === `/api/knowledge-base/spaces/${agentSpaceId}/pages`
        || path === `/api/knowledge-base/spaces/${agentSpaceId}/page-summaries`) {
        const rows = (await Promise.all(ownedPageIds.map(id => provider.getPage(organizationId, id)))).map(envelope)
        return json(path.endsWith('/page-summaries') ? documentListing(rows) : rows)
      }
      const ownedId = ownedPageIds.find(id => path === `/api/knowledge-base/pages/${id}`)
      if (ownedId) return json(envelope(await provider.getPage(organizationId, ownedId)))
      const ownedVersions = ownedPageIds.find(id => path === `/api/knowledge-base/pages/${id}/versions`)
      if (ownedVersions) return json(await provider.listVersions(organizationId, ownedVersions))
      if (ownedPageIds.some(id => path === `/api/knowledge-base/pages/${id}/attachments`
        || path.startsWith(`/api/knowledge-base/pages/${id}/versions/`))) {
        const response = await wire.inject({ url: path, method: route.request().method() })
        return route.fulfill({ status: response.statusCode, headers: response.headers, body: response.rawPayload })
      }
      if (path.startsWith('/api/knowledge-base/directory/')) {
        const response = await wire.inject({ url: path })
        return route.fulfill({ status: response.statusCode, contentType: 'application/json', body: response.body })
      }
      if (path.endsWith('/conversations') || path.endsWith('/conversation-summaries')) {
        return route.fulfill({ json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      }
      if (path === '/api/mcp/tools') return json([])
      if (path === '/api/integrations/products/deep-crm/agent-tools') return json({
        agentId, agentKind: 'shared', viewerCanGrant: true, viewerCanEdit: true, teams: [] })
      if (path === '/api/inference/tiers') return json({ referenceCredits: null, residency: 'global', tiers: [] })
      if (path === '/api/settings/scoped') return json({ settings: [] })
      if (path.includes('/model-tiers')) return json({ enabled: false, tiers: [] })
      if (path.includes('/models') || path === '/api/tools') return json([])
      return route.fallback()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
    page.on('requestfailed', request => {
      if (request.failure()?.errorText !== 'net::ERR_ABORTED') {
        console.error(`Failed ${request.url()}: ${request.failure()?.errorText}`)
      }
    })
    page.on('response', response => {
      if (response.status() >= 400) console.error(`HTTP ${response.status()} ${response.url()}`)
    })
    const capture = async state => {
      await page.waitForTimeout(400)
      await page.screenshot({ path: resolve(output, `${revision}-${width}-${state}.png`),
        fullPage: true, animations: 'disabled' })
      captures.push({ width, state, file: `${revision}-${width}-${state}.png` })
      console.log(`Captured ${revision} ${width} ${state}`)
    }
    await page.goto(`${ADMIN_URL}/knowledge-base/agents?view=columns`,
      { waitUntil: 'domcontentloaded', timeout: 120_000 })
    await page.getByRole('option', { name: new RegExp(expected) }).waitFor().catch(async error => {
      console.error((await page.locator('body').innerText()).slice(0, 2200)); console.error(errors)
      await capture('failed-directory'); throw error
    })
    await capture('directory')
    await page.getByRole('option', { name: new RegExp(expected) }).click()
    await page.getByText('Agent notes', { exact: true }).first().waitFor()
    await capture('home')
    await page.goto(`${ADMIN_URL}/knowledge-base/agents/${agentId}?view=tree`, { waitUntil: 'domcontentloaded' })
    await page.getByText(expected, { exact: true }).first().waitFor()
    await capture('tree')
    const homeRow = page.locator(`[data-finder-tree-row][data-finder-row="${agentSpaceId}"]`).first()
    await updateAgentRecord(prisma, agentId, { organizationId, userId: owner.id, teamId: team.id, sourceActor: actor },
      { organizationId, name: 'Research Coordinator' })
    if (!before) await (width < 1024
      ? page.getByRole('heading', { name: 'Research Coordinator', exact: true })
      : homeRow.getByText('Research Coordinator', { exact: true })).waitFor()
    else await page.waitForTimeout(500)
    await capture('tree-live-rename')
    await updateAgentRecord(prisma, agentId, { organizationId, userId: owner.id, teamId: team.id, sourceActor: actor },
      { organizationId, name: 'The Sales Guy' })
    if (!before) await (width < 1024
      ? page.getByRole('heading', { name: 'The Sales Guy', exact: true })
      : homeRow.getByText('The Sales Guy', { exact: true })).waitFor()
    await page.goto(`${ADMIN_URL}/knowledge-base/agents/${agentId}/items/${agentPageId}`,
      { waitUntil: 'domcontentloaded' })
    await page.getByText('Agent notes', { exact: true }).first().waitFor()
    await page.getByText('Laundry options', { exact: true }).first().waitFor()
    await capture('document')
    await page.goto(`${ADMIN_URL}/knowledge-base/agents/${agentId}/items/${identity.pageId}?view=columns`,
      { waitUntil: 'domcontentloaded' })
    await page.getByTestId('markdown-file-preview').waitFor()
    await page.getByText('Research reference.txt', { exact: true }).waitFor()
    await capture('saved-source-attachments')
    coreMode = true
    holdRead = true
    await page.goto(`${ADMIN_URL}/admin/agents/${agentId}?tab=instructions`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: 'The Sales Guy', exact: true }).first().waitFor()
    await capture('instructions-loading')
    holdRead = false
    releaseRead?.()
    if (before) {
      await page.waitForTimeout(10_000)
    } else {
      await page.getByRole('textbox', { name: 'Instructions', exact: true }).waitFor()
      assert.equal(await page.getByRole('textbox', { name: 'Instructions', exact: true }).inputValue(),
        'Coordinate research using the shared product and workflow guides.')
    }
    await capture('instructions-empty-source')
    if (before) {
      failRead = true
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.waitForTimeout(10_000)
      await capture('instructions-unavailable')
      failRead = false
      await page.goto(`${ADMIN_URL}/channels/${fixture.ids.channel}?tab=agent`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('channel-agent-panel').waitFor()
      await capture('channel-card-published')
      for (const state of ['loading', 'refused', 'error']) {
        holdRead = state === 'loading'; denyRead = state === 'refused'; failRead = state === 'error'
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.getByTestId('channel-agent-panel').waitFor()
        await capture(`channel-card-${state}`)
        holdRead = false; denyRead = false; failRead = false; releaseRead?.()
      }
    }
    if (!before) {
      failRead = true
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('Couldn’t load this agent’s instructions.').waitFor()
      assert.equal(await page.getByRole('textbox', { name: 'Instructions', exact: true }).count(), 0)
      await capture('instructions-unavailable')
      failRead = false
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      const instructions = page.getByRole('textbox', { name: 'Instructions', exact: true })
      await instructions.waitFor()
      await capture('instructions-retry')
      denyRead = true
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('You can see this agent, but not its instructions or documents.', { exact: true }).waitFor()
      assert.equal(await page.getByRole('textbox', { name: 'Instructions', exact: true }).count(), 0)
      await capture('instructions-no-access')
      denyRead = false
      await page.reload({ waitUntil: 'domcontentloaded' })
      await instructions.waitFor()
      const amended = 'Coordinate research using the shared product and workflow guides. Keep source links.'
      await instructions.fill(amended)
      await instructions.blur()
      await page.waitForTimeout(2_500)
      assert.equal((await readCanonicalAgentCore(prisma, files, coreInput)).systemPrompt, amended)
      await capture('instructions-published')
      await page.goto(`${ADMIN_URL}/knowledge-base/agents/${agentId}/items/${identity.pageId}?view=columns`,
        { waitUntil: 'domcontentloaded' })
      await page.getByTestId('markdown-file-preview').getByText(amended, { exact: true }).waitFor()
      await capture('core-document-published')
      await page.goto(`${ADMIN_URL}/channels/${fixture.ids.channel}?tab=agent`, { waitUntil: 'domcontentloaded' })
      const card = page.getByTestId('channel-agent-panel')
      await card.getByText(amended, { exact: true }).waitFor()
      await capture('channel-card-published')
      holdRead = true
      await page.reload({ waitUntil: 'domcontentloaded' })
      await card.getByText('Loading…', { exact: true }).waitFor()
      await capture('channel-card-loading')
      holdRead = false
      releaseRead?.()
      await card.getByText(amended, { exact: true }).waitFor()
      denyRead = true
      await page.reload({ waitUntil: 'domcontentloaded' })
      await card.getByText('You can see this agent, but not its instructions or documents.', { exact: true }).waitFor()
      assert.equal((await card.innerText()).includes(amended), false)
      await capture('channel-card-refused')
      denyRead = false
      failRead = true
      await page.reload({ waitUntil: 'domcontentloaded' })
      await card.getByText('Couldn’t load this agent’s instructions.').waitFor()
      assert.equal((await card.innerText()).includes(amended), false)
      await capture('channel-card-error')
      failRead = false
      await card.getByRole('button', { name: 'Retry', exact: true }).first().click()
      await card.getByText(amended, { exact: true }).waitFor()
      await capture('channel-card-retry')
      await writeCanonicalAgentCore(prisma, provider, files, { agentId, organizationId, userId: owner.id,
        actor: { organizationId, userId: owner.id, teamId: team.id, sourceActor: actor },
        attribution: { actorId: owner.id, actorType: 'user', organizationId },
        systemPrompt: 'Coordinate research using the shared product and workflow guides.' })
    }
    coreMode = false
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(output, `${revision}-manifest.json`), JSON.stringify({ sourceRevision, revision,
    baseRevision: '7df8dce36efb59feb1e8559578d7f55ee80c81a0', viewports: [1280, 390], captures }, null, 2))
} catch (error) {
  if (server) console.error(server.output().slice(-6000))
  throw error
} finally {
  await browser?.close()
  await wire?.close()
  await listener?.end()
  if (server) await stopProcess(server)
  if (organizationId) await prisma.organization.delete({ where: { id: organizationId } })
  if (ownerId) await prisma.user.delete({ where: { id: ownerId } })
  await prisma.$disconnect()
}
