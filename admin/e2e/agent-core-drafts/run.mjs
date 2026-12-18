import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// The browser uses real document, reconciliation and autosave routes against
// scratch storage. Only the unrelated shell and directory envelopes are fixtures.
const root = process.env.AGENT_CORE_DRAFTS_REPO_ROOT ?? fileURLToPath(new URL('../../../', import.meta.url))
const fromRoot = path => import(pathToFileURL(resolve(root, path)).href)
const require = createRequire(resolve(root, 'api/package.json'))
const { PrismaClient } = await import(pathToFileURL(require.resolve('@prisma/client')).href)
const { AuthorizedActionContextSchema, AgentRecordSchema, ModelTierOffersSchema } =
  await import(pathToFileURL(require.resolve('@nessie/schemas')).href)
const { default: Fastify } = await import(pathToFileURL(require.resolve('fastify')).href)
const { collectStream, createFileService, prepareActorHumanAuthority, createUoaHumanAdmission } =
  await import(pathToFileURL(require.resolve('@nessie/runtime')).href)
const { ensureCanonicalAgentCore, readCanonicalAgentCore, createNativeKnowledgeProvider } =
  await import(pathToFileURL(require.resolve('@nessie/knowledge')).href)
const { registerAgentConfigurationRoutes } = await fromRoot('api/src/routes/agent-configuration-routes.ts')
const { createKnowledgeAccess } = await fromRoot('api/src/routes/knowledge-base-access.ts')
const { seedDefaultPolicies } = await fromRoot('api/src/services/policy-seed.ts')
const { registerKnowledgePageReadRoutes } = await fromRoot('api/src/routes/knowledge-page-reads.ts')
const { registerKnowledgeBaseFileRoutes } = await fromRoot('api/src/routes/knowledge-base-files.ts')
const { registerAgentDocumentRoutes } = await fromRoot('api/src/routes/agent-documents.ts')
const { installDocumentFixtures, agentId, agentSpaceId, documentListing } =
  await fromRoot('admin/e2e/document-reader/fixtures.mjs')
const { ADMIN_URL } = await fromRoot('admin/e2e/navigation/lib/config.mjs')
const { startAdmin, stopProcess } = await fromRoot('admin/e2e/navigation/lib/servers.mjs')
const { launchBrowser } = await fromRoot('admin/e2e/navigation/lib/browser.mjs')
const output = process.env.AGENT_CORE_DRAFTS_EVIDENCE_DIR
if (!output || !process.env.DATABASE_URL) throw new Error('Set DATABASE_URL and an evidence directory outside the checkout')
const width = Number(process.env.AGENT_CORE_DRAFTS_WIDTH ?? 1280)
const label = 'after'
const sourceRevision = process.env.AGENT_CORE_DRAFTS_REVISION
  ?? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const prisma = new PrismaClient()
const captures = []
let organizationId
const userIds = []
let wire
let server
let browser
let currentPage
try {
  const org = await prisma.organization.create({ data: { name: `Draft browser ${randomUUID()}` } })
  organizationId = org.id
  const project = await prisma.project.create({ data: { name: 'Sales', organizationId } })
  const team = await prisma.team.create({ data: { name: 'Sales', projectId: project.id } })
  const people = []
  for (const name of ['Alex', 'Reader']) {
    const user = await prisma.user.create({ data: { email: `restore-${randomUUID()}@example.test`, displayName: name } })
    userIds.push(user.id); people.push(user)
    await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
  }
  const [owner] = people
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const channel = await prisma.channel.create({ data: { organizationId, projectId: project.id, teamId: team.id,
    label: 'Sales research', slug: `restore-${randomUUID()}`, visibility: 'public' } })
  await prisma.agent.create({ data: { id: agentId, name: 'The Sales Guy', organizationId,
    teamId: team.id, ownerUserId: owner.id, projectId: project.id, visibility: 'team',
    systemPrompt: '', speakingStyle: '' } })
  await prisma.agentBinding.create({ data: { agentId, channelId: channel.id } })
  await prisma.knowledgeSpace.create({ data: { id: agentSpaceId, name: 'The Sales Guy — Documents',
    organizationId, projectId: project.id, ownerAgentId: agentId, createdBy: agentId,
    teamId: team.id, visibility: 'private', metadata: { agentDocs: true } } })
  const blobs = new Map()
  const storage = { put: async (key, bytes) => { blobs.set(key, bytes) }, get: async key => blobs.get(key) ?? null,
    delete: async key => { blobs.delete(key) }, putStream: async (key, input) => {
      const bytes = await collectStream(input); blobs.set(key, bytes); return { bytesWritten: bytes.length }
    }, getStream: async key => blobs.has(key) ? Readable.from([blobs.get(key)]) : null }
  const files = createFileService({ prisma, storage, maxUploadBytes: 1_000_000 })
  const provider = createNativeKnowledgeProvider(prisma, {
    readMarkdownAttachment: async (id, org) => (await files.openStream(id, org))?.stream ?? null })
  const attribution = { actorId: owner.id, actorType: 'user', organizationId }
  const coreInput = { agentId, organizationId, authorId: owner.id, authorType: 'user', uploaderId: owner.id, attribution }
  const initial = await ensureCanonicalAgentCore(prisma, provider, files, coreInput)
  const { pageId } = initial.documents.find(document => document.role === 'identity')
  const manner = initial.documents.find(document => document.role === 'working_rules')
  const stage = async (text, target = pageId) => {
    const stored = await files.store({ attribution, organizationId, uploaderId: owner.id,
      filename: target === pageId ? 'AGENTS.md' : 'personality.md',
      mime: 'text/markdown', body: Readable.from([Buffer.from(text)]),
      scope: { projectId: project.id, teamId: team.id, spaceId: agentSpaceId } })
    return provider.addFileVersion({ ...coreInput, pageId: target, attachmentId: stored.attachment.id })
  }
  const draft = await stage('Check the original sources before replying.')
  assert.equal(draft.versionNumber, 2)
  await prisma.$transaction(tx => seedDefaultPolicies(tx, organizationId, owner.id))
  const actors = []
  for (const user of people) {
    const admitted = await prepareActorHumanAuthority(createUoaHumanAdmission(prisma),
      AuthorizedActionContextSchema.parse({ actor: { actorId: user.id, actorType: 'user' },
        tenant: { organizationId, teamId: team.id }, actionContext: { requestId: randomUUID() } }))
    assert.equal(admitted.decision.status, 'allowed'); actors.push(admitted.actorContext)
  }
  let actor = actors[0]
  wire = Fastify()
  const deps = { prisma, fileService: files, knowledgeProvider: provider,
    requireActorContext: () => actor, isAgentAccessibleToActor: async (_actor, id) => id === agentId }
  registerAgentDocumentRoutes(wire, deps)
  registerKnowledgePageReadRoutes(wire, deps, createKnowledgeAccess(deps))
  registerKnowledgeBaseFileRoutes(wire, deps)
  registerAgentConfigurationRoutes(wire, deps, createKnowledgeAccess(deps))
  await mkdir(output, { recursive: true })
  server = await startAdmin({ reuseExisting: false })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 1024 })
    const fixture = await installDocumentFixtures(context)
    const updates = []
    const downloads = []
    const stamp = '2026-10-26T12:00:00.000Z'
    const offers = ModelTierOffersSchema.parse({
      referenceCredits: null, residency: 'global', residencySource: 'organisation_default', surchargePercent: 0,
      tiers: [{ access: 'everyone', selectable: true, tier: 'medium', effort: 'medium', estimate: null,
        model: 'fixture', displayName: 'Research model', provider: 'fixture', providerDisplayName: 'Fixture' }],
    })
    const record = AgentRecordSchema.parse({ id: agentId, name: 'The Sales Guy', role: 'Research coordinator',
      status: 'idle', visibility: 'team', ownerUserId: fixture.ids.user, agentKind: 'shared', systemManaged: false,
      todosEnabled: false, systemPrompt: 'Retired source must not reach a header action.', lastActivityAt: stamp, createdAt: stamp, updatedAt: stamp,
      channelIds: [fixture.ids.channel], teamId: fixture.ids.team })
    await context.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      const path = url.pathname
      const json = data => route.fulfill({ json: { data } })
      const visibleRecord = { ...record, ownerUserId: actor === actors[0] ? fixture.ids.user : owner.id }
      if (path === '/api/auth/me') return json({
        auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
        context: { bootstrapMode: false, channelId: null, organizationId: fixture.ids.organization,
          projectId: fixture.ids.project, teamId: fixture.ids.team },
        session: { issuedAt: stamp, sessionId: agentId },
        user: { superAdmin: false, displayName: actor === actors[0] ? 'Alex Example' : 'Reader Example',
          email: 'viewer@example.test', id: fixture.ids.user, roleIds: ['member'] },
      })
      if (path.endsWith('/store')) return json({ listing: null, openVersion: null, origin: null })
      if (path === '/api/v1/agents/voice/telephone/models') return json({ protocolVersion: '1', models: [], unavailable: [] })
      if (path.endsWith('/telephone-voice')) return json({ enabled: false, provider: null, model: null, voice: null })
      const agentPath = `/api/v1/agents/${agentId}`
      const method = route.request().method()
      if (path === agentPath + '/docs' || path === agentPath + '/core-documents/reconcile'
        || (path === agentPath && method === 'PUT')) {
        const result = await wire.inject({ method, url: path + url.search,
          ...(method === 'GET' ? {} : { payload: route.request().postDataJSON() }) })
        if (method === 'PUT') updates.push(result.statusCode)
        if (result.statusCode >= 400) console.log('Route response', result.statusCode, result.body.slice(0, 300))
        return route.fulfill({ status: result.statusCode, contentType: 'application/json', body: result.body })
      }
      if (path === agentPath) return json(visibleRecord)
      const pagePath = `/api/v1/knowledge/pages/${pageId}`
      if (path === pagePath || path === pagePath + '/versions' || path.startsWith(pagePath + '/versions/')) {
        const response = await wire.inject({ method, url: path + url.search })
        if (path.endsWith('/download')) downloads.push(path.split('/').at(-2))
        return route.fulfill({ status: response.statusCode, contentType: response.headers['content-type'],
          body: response.rawPayload })
      }
      if (path === `/api/v1/knowledge/directory/pages/${pageId}`
        || path.startsWith(`/api/v1/knowledge/spaces/${agentSpaceId}/page`)) {
        const row = { ...await provider.getPage(organizationId, pageId), childPageIds: [],
          sourceRef: 'knowledge:' + pageId, visibilityReason: 'owner', policyChainTrace: [] }
        if (path.includes('/directory/')) return json({ page: documentListing([row])[0], listInSpace: true, shared: null,
          home: { spaceId: agentSpaceId, spaceName: 'The Sales Guy — Documents', rootKind: 'agent',
            projectId: fixture.ids.project, projectName: null, ownerAgentId: agentId, parentPath: [] } })
        return json(path.endsWith('/pages') ? [row] : documentListing([row]))
      }
      if (path === pagePath + '/presence') return json({ published: true })
      if (path === pagePath + '/live') return route.fulfill({ contentType: 'text/event-stream', body: ': connected\n\n' })
      if (path === '/api/v1/agents') return json([visibleRecord])
      if (path.includes('/model-funding')) return json({ current: null, version: null, canRevoke: false, options: [] })
      if (path.endsWith('/triggers') || path.endsWith('/triggers/activity') || path.endsWith('/trigger-sources')) return json([])
      if (path.endsWith('/status')) return json({ agentId, status: 'idle', since: stamp, activeSubAgents: [], lastActivityAt: stamp })
      if (path.endsWith('/memory')) return json({ canChange: false, enabled: false, refusal: null,
        connection: { configured: false, service: null, identityReady: false } })
      if (path.endsWith('/memories')) return route.fulfill({ json: { data: { card: null, nextOffset: null,
        records: [], retrieval: 'list', scope: 'personal' }, meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      if (path.endsWith('/skills')) return json({ mode: 'all_published', revision: 0, selections: [],
        effective: [], canEdit: false, unavailableSelections: [] })
      if (path.endsWith('/skills/catalogue') || path.endsWith('/skills/categories')) return route.fulfill({
        json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      if (path.endsWith('/specialists')) return json({ rootAgentId: agentId, revision: agentId,
        nodes: [{ agentId, name: record.name, role: record.role, provider: null, model: null,
          status: 'idle', canEdit: false }], edges: [], assignments: [], jobs: [], canEdit: false, truncated: false })
      if (path === '/api/v1/integrations/products/deep-crm/agent-tools') return json({
        agentId, agentKind: 'shared', viewerCanGrant: true, viewerCanEdit: true, teams: [] })
      if (path.endsWith('/activity')) return json({ agentId, status: 'idle', recentToolCalls: [], subAgents: [] })
      if (path.endsWith('/children')) return json([])
      if (path === agentPath + '/run-failures') return json({ failures: [] })
      if (path === '/api/v1/agents/recruits') return json({ recruits: [] })
      if (path === `/api/v1/agents/recruits/agents/${agentId}/setup`) return json({ recruitKey: null, items: [] })
      if (path.endsWith('/mailbox')) return json(null)
      if (path.endsWith('/conversations') || path.endsWith('/conversation-summaries')) {
        return route.fulfill({ json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      }
      if (path.includes('/models') || path === '/api/v1/integrations/tools' || path === '/api/v1/integrations/mcp/tools') return json([])
      if (path === '/api/v1/inference/tiers') return json(offers)
      if (path === '/api/v1/workflows/settings/scoped') return json({ settings: [] })
      if (path.includes('/model-tiers')) return json({ enabled: false, tiers: [] })
      return route.fallback()
    })
    // On a cold checkout Vite discovers more dependencies when Documents
    // first loads. Let it finish both routes before one React tree spans them.
    const warm = await context.newPage()
    for (const path of [`/admin/agents/${agentId}?tab=about`,
      `/knowledge-base/spaces/${agentSpaceId}/items/${pageId}?versionId=${draft.id}`]) {
      await warm.goto(ADMIN_URL + path, { waitUntil: 'networkidle', timeout: 180_000 })
    }
    await warm.close()
    downloads.length = 0
    const page = await context.newPage()
    currentPage = page
    page.setDefaultTimeout(60_000)
    const errors = []
    page.on('pageerror', error => { errors.push(String(error)); console.error(String(error)) })
    page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
    const capture = async state => {
      await page.waitForTimeout(300)
      const file = `${label}-${width}-${state}.png`
      await page.screenshot({ path: resolve(output, file), fullPage: true, animations: 'disabled' })
      captures.push({ width, state, file }); console.log(`Captured ${file}`)
    }
    const visit = tab => page.goto(`${ADMIN_URL}/admin/agents/${agentId}?tab=${tab}`, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    const button = name => page.getByRole('button', { name, exact: true })
    const instructions = page.getByRole('textbox', { name: 'Instructions', exact: true })
    const fence = async (published, pending) => {
      console.log('Checking About', { published, pending })
      await page.getByText(`The agent uses AGENTS.md v${published}.`, { exact: false }).waitFor()
      await page.getByText(`A person saved draft v${pending} `, { exact: false }).waitFor()
      assert.ok(await instructions.isDisabled())
    }
    const decide = async name => {
      await button(name).click()
      await page.getByText(name + '?', { exact: true }).waitFor()
      await capture('confirmation-' + captures.length)
      await button('Confirm').click()
      await button('Open draft').waitFor({ state: 'hidden' })
      assert.ok(await instructions.isEditable())
      assert.equal(await instructions.inputValue(), 'Check the original sources before replying.')
    }
    await visit('about')
    await fence(1, 2)
    assert.equal(await page.getByText('Its model is no longer available', { exact: false }).count(), 0)
    await capture('pending')
    await button('Open draft').click()
    await page.waitForURL(url => url.searchParams.get('versionId') === draft.id)
    await page.getByTestId('markdown-file-preview').getByText('Check the original sources before replying.').waitFor()
    assert.equal(downloads.at(-1), draft.id)
    await capture('version')
    await page.goBack()
    await fence(1, 2)
    await decide('Use draft v2')
    await capture('published')
    await stage('Reject this change.')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await fence(2, 3)
    await decide('Keep current version')
    assert.equal((await readCanonicalAgentCore(prisma, files, coreInput)).systemPrompt,
      'Check the original sources before replying.')
    await capture('kept')
    const reviewed = await stage('Review this newer change.')
    await stage('A quieter manner.', manner.pageId)
    await instructions.fill('An unsaved edit.')
    await instructions.blur()
    await page.getByText('Your changes weren’t saved. Copy your edits before choosing a version.').waitFor()
    await fence(4, 5)
    assert.equal(await instructions.inputValue(), 'An unsaved edit.')
    assert.equal(await page.getByTestId('agent-save-status').getByRole('button').count(), 0)
    assert.deepEqual(updates, [409])
    // Both fields are fenced. Resolving personality must not discard the
    // local AGENTS.md text or its copy-before-choosing message.
    await button('Use draft v2').click()
    await button('Confirm').click()
    await button('Use draft v2').waitFor({ state: 'hidden' })
    const style = page.getByTestId('agent-manner').locator('textarea')
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="agent-manner"] textarea')?.value === 'A quieter manner.')
    assert.ok(await style.isEditable())
    assert.equal(await instructions.inputValue(), 'An unsaved edit.')
    await page.getByText('Your changes weren’t saved. Copy your edits before choosing a version.').waitFor()
    await capture('conflict')
    actor = actors[1]
    await page.reload({ waitUntil: 'domcontentloaded' })
    await fence(4, 5)
    const askEditor = page.getByText('Ask someone who can edit this agent and read every version of the file',
      { exact: false })
    await askEditor.waitFor()
    assert.equal(await button('Use draft v5').count(), 0)
    assert.equal(await button('Keep current version').count(), 0)
    await capture('reader')
    // The open link binds the displayed revision even when the same draft id
    // has advanced since About loaded.
    const later = await stage('A later upload that was not shown on About.')
    assert.equal(later.id, reviewed.id)
    assert.equal(later.draftRevision, reviewed.draftRevision + 1)
    await button('Open draft').click()
    await page.waitForURL(url => url.searchParams.get('versionId') === reviewed.id
      && url.searchParams.get('draftRevision') === String(reviewed.draftRevision))
    await page.getByText('Preview unavailable.', { exact: true }).waitFor()
    assert.equal(await page.getByTestId('markdown-file-preview').count(), 0)
    await capture('stale-review')

    // Keep a restricted draft. The next upload is readable in isolation,
    // but the reader cannot open its history while v9 remains private.
    actor = actors[0]
    await prisma.knowledgePageVersion.update({ where: { id: later.id }, data: { versionNumber: 9 } })
    await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId, versionId: later.id,
      scopeType: 'user', scopeId: owner.id } })
    await visit('about')
    await fence(4, 9)
    await decide('Keep current version')
    const next = await stage('Check two sources.')
    assert.equal(next.versionNumber, 11)
    actor = actors[1]
    await page.reload({ waitUntil: 'domcontentloaded' })
    await askEditor.waitFor()
    await page.getByText('The agent uses AGENTS.md v10.', { exact: false }).waitFor()
    for (const name of ['Open draft', 'Use draft v11', 'Keep current version']) assert.equal(await button(name).count(), 0)
    await capture('restricted-history')
    actor = actors[0]
    await page.reload({ waitUntil: 'domcontentloaded' })
    await fence(10, 11)
    await button('Open draft').click()
    await page.getByTestId('markdown-file-preview').getByText('Check two sources.').waitFor()
    assert.equal(downloads.at(-1), next.id)
    await page.goBack()
    await fence(10, 11)
    await button('Use draft v11').click()
    await button('Confirm').click()
    await button('Open draft').waitFor({ state: 'hidden' })
    assert.equal(await instructions.inputValue(), 'Check two sources.')
    await capture('resolved-history')
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(output, `${label}-${width}-manifest.json`), JSON.stringify({ sourceRevision, captures }, null, 2))
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    console.error((await currentPage.locator('body').innerText()).slice(0, 4000))
    await currentPage.screenshot({ path: resolve(output, `${label}-failed.png`), fullPage: true })
  }
  if (server) console.error(server.output().slice(-3500))
  throw error
} finally {
  await browser?.close(); await wire?.close()
  if (server) await stopProcess(server)
  if (organizationId) await prisma.organization.delete({ where: { id: organizationId } })
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.$disconnect()
}
