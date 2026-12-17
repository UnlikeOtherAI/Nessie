import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// This same journey runs against the actual base and final sources. Only
// unrelated shell data and explicit transport failures are synthetic.
const root = process.env.AGENT_CORE_RESTORE_REPO_ROOT ?? fileURLToPath(new URL('../../../', import.meta.url))
const fromRoot = path => import(pathToFileURL(resolve(root, path)).href)
const require = createRequire(resolve(root, 'api/package.json'))
const { PrismaClient } = await import(pathToFileURL(require.resolve('@prisma/client')).href)
const { AuthorizedActionContextSchema, AgentRecordSchema } = await import(pathToFileURL(require.resolve('@nessie/schemas')).href)
const { default: Fastify } = await import(pathToFileURL(require.resolve('fastify')).href)
const { collectStream, createFileService, prepareActorHumanAuthority, createUoaHumanAdmission } =
  await import(pathToFileURL(require.resolve('@nessie/runtime')).href)
const { ensureCanonicalAgentCore, readCanonicalAgentCore, writeCanonicalAgentCore } =
  await fromRoot('packages/knowledge/src/agent-core-write.ts')
const { updateAgentRecord } = await fromRoot('packages/team-admin/src/agent-update.ts')
const { registerAgentDocumentRoutes } = await fromRoot('api/src/routes/agent-documents.ts')
const { createNativeKnowledgeProvider } = await fromRoot('packages/knowledge/src/native-provider.ts')
const { installDocumentFixtures, agentId, agentSpaceId } = await fromRoot('admin/e2e/document-reader/fixtures.mjs')
const { ADMIN_URL } = await fromRoot('admin/e2e/navigation/lib/config.mjs')
const { startAdmin, stopProcess } = await fromRoot('admin/e2e/navigation/lib/servers.mjs')
const { launchBrowser } = await fromRoot('admin/e2e/navigation/lib/browser.mjs')
const output = process.env.AGENT_CORE_RESTORE_EVIDENCE_DIR
if (!output || !process.env.DATABASE_URL) throw new Error('Set DATABASE_URL and an evidence directory outside the checkout')
const before = process.env.AGENT_CORE_RESTORE_BASELINE === '1'
const label = before ? 'before' : 'after'
const sourceRevision = process.env.AGENT_CORE_RESTORE_REVISION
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
  const org = await prisma.organization.create({ data: { name: `Restore browser ${randomUUID()}` } })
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
    systemPrompt: 'Use verified sources. Save simulations in Nessie Documents only.', speakingStyle: '' } })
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
  const style = initial.documents.find(document => document.role === 'working_rules')
  const actors = []
  for (const user of people) {
    const admitted = await prepareActorHumanAuthority(createUoaHumanAdmission(prisma),
      AuthorizedActionContextSchema.parse({ actor: { actorId: user.id, actorType: 'user' },
        tenant: { organizationId, teamId: team.id }, actionContext: { requestId: randomUUID() } }))
    assert.equal(admitted.decision.status, 'allowed'); actors.push(admitted.actorContext)
  }
  const editActor = { organizationId, userId: owner.id, teamId: team.id, sourceActor: actors[0] }
  let actor = actors[0]
  wire = Fastify()
  registerAgentDocumentRoutes(wire, { prisma, fileService: files, knowledgeProvider: provider,
    requireActorContext: () => actor, isAgentAccessibleToActor: async (_actor, id) => id === agentId })
  await mkdir(output, { recursive: true })
  server = await startAdmin({ reuseExisting: false })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    actor = actors[0]
    const saved = await prisma.knowledgePage.findUniqueOrThrow({ where: { id: style.pageId },
      include: { publishedVersion: true } })
    if (saved.publishedVersion?.attachmentId) {
      await files.delete(saved.publishedVersion.attachmentId, organizationId, attribution)
    }
    await prisma.knowledgePage.update({ where: { id: style.pageId }, data: { status: 'archived' } })
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 1024 })
    const fixture = await installDocumentFixtures(context)
    let failRead = false
    let failRestore = false
    let holdRead = false
    let holdRestore = false
    let releaseRead
    let releaseRestore
    const updates = []
    const avatarRequests = []
    const stamp = '2026-10-26T12:00:00.000Z'
    const record = AgentRecordSchema.parse({ id: agentId, name: 'The Sales Guy', role: 'Research coordinator',
      status: 'idle', visibility: 'team', ownerUserId: fixture.ids.user, agentKind: 'shared', systemManaged: false,
      todosEnabled: false, systemPrompt: 'Retired source must not reach a header action.', lastActivityAt: stamp, createdAt: stamp, updatedAt: stamp,
      channelIds: [fixture.ids.channel], teamId: fixture.ids.team })
    await context.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname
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
      if (path.endsWith('/avatar/generate')) {
        avatarRequests.push(route.request().postDataJSON())
        return json({ avatarAttachmentId: agentId, avatarBackgroundColor: '#D5E8FA' })
      }
      if (path.endsWith('/store')) return json({ listing: null, openVersion: null, origin: null })
      if (path === '/api/v1/agents/voice/telephone/models') return json({ protocolVersion: '1', models: [], unavailable: [] })
      if (path.endsWith('/telephone-voice')) return json({ enabled: false, provider: null, model: null, voice: null })
      if (path === `/api/v1/agents/${agentId}/docs`) {
        if (holdRead) await new Promise(done => { releaseRead = done })
        if (failRead) return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } })
        const result = await wire.inject({ url: path })
        return route.fulfill({ status: result.statusCode, contentType: 'application/json', body: result.body })
      }
      if (path === `/api/v1/agents/${agentId}/core-documents/restore`) {
        if (holdRestore) await new Promise(done => { releaseRestore = done })
        if (failRestore) return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } })
        const result = await wire.inject({ url: path, method: 'POST', payload: route.request().postDataJSON() })
        return route.fulfill({ status: result.statusCode, contentType: 'application/json', body: result.body })
      }
      if (path === `/api/v1/agents/${agentId}`) {
        if (route.request().method() === 'PUT') {
          const input = route.request().postDataJSON(); updates.push(input)
          if (input.systemPrompt !== undefined || input.speakingStyle !== undefined || input.instructionsVersion) {
            await writeCanonicalAgentCore(prisma, provider, files, { ...coreInput, userId: owner.id, actor: editActor,
              ...(input.systemPrompt === undefined ? {} : { systemPrompt: input.systemPrompt }),
              ...(input.speakingStyle === undefined ? {} : { speakingStyle: input.speakingStyle }),
              versionIntent: input.instructionsVersion ? 'version' : 'autosave' })
          } else await updateAgentRecord(prisma, agentId, editActor, { organizationId, ...input })
        }
        return json({ ...visibleRecord, name: (await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).name })
      }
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
      if (path === `/api/v1/agents/${agentId}/run-failures`) return json({ failures: [] })
      if (path.endsWith('/mailbox')) return json(null)
      if (path.endsWith('/conversations') || path.endsWith('/conversation-summaries')) {
        return route.fulfill({ json: { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      }
      if (path.includes('/models') || path === '/api/v1/integrations/tools' || path === '/api/v1/integrations/mcp/tools') return json([])
      if (path === '/api/v1/inference/tiers') return json({ referenceCredits: null, residency: 'global', tiers: [] })
      if (path === '/api/v1/workflows/settings/scoped') return json({ settings: [] })
      if (path.includes('/model-tiers')) return json({ enabled: false, tiers: [] })
      return route.fallback()
    })
    const page = await context.newPage()
    currentPage = page
    page.setDefaultTimeout(20_000)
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
    const section = async (tab, name) => {
      if (['access', 'activity', 'memories'].includes(tab)) {
        await page.getByRole('tab', { name: 'Advanced', exact: true }).click()
        await page.getByTestId(`agent-advanced-${tab}`).click()
      } else {
        await page.getByRole('tab', { name, exact: true }).click()
      }
      await page.getByTestId(`agent-tab-${tab}`).waitFor()
    }
    holdRead = true
    await visit('instructions')
    await page.getByRole('heading', { name: 'The Sales Guy', exact: true }).first().waitFor()
    await capture('loading')
    holdRead = false; releaseRead?.()
    const unavailable = page.getByText('Couldn’t load this agent’s instructions.')
    const restoreButton = page.getByRole('button', { name: 'Restore required file', exact: true })
    if (before) await unavailable.waitFor(); else await restoreButton.waitFor()
    assert.equal(await page.getByRole('textbox', { name: 'Instructions', exact: true }).count(), 0)
    await capture('required-file')
    const otherTabs = [['about', 'About'], ['memories', 'Memories'], ['skills', 'Skills'],
      ['access', 'Access'], ['todos', 'To-dos'], ['sub-agents', 'Sub-agents'], ['schedule', 'Triggers']]
    if (before) {
      for (const [tab] of otherTabs) { await visit(tab); await unavailable.waitFor(); await capture(tab) }
      await visit('settings'); await unavailable.waitFor(); await capture('settings')
      await visit('activity'); await unavailable.waitFor(); await capture('activity')
      await visit('instructions'); await unavailable.waitFor(); await capture('restore-unavailable')
    } else {
      await page.getByRole('button', { name: 'Edit The Sales Guy avatar', exact: true }).click()
      const avatarDialog = page.getByRole('dialog', { name: 'The Sales Guy avatar', exact: true })
      await avatarDialog.getByRole('button', { name: 'Generate with AI', exact: true }).click()
      await avatarDialog.getByRole('button', { name: 'Use this', exact: true }).waitFor()
      assert.equal(avatarRequests.length, 1)
      assert.equal(avatarRequests[0].systemPrompt, '', 'an available header action cannot use unreadable retired source')
      await avatarDialog.getByRole('button', { name: 'Close', exact: true }).click()
      for (const [tab, name] of otherTabs) {
        await section(tab, name); await capture(tab)
      }
      await section('about', 'About')
      await page.getByRole('textbox', { name: 'Name', exact: true }).fill('The Sales Guy simulation')
      await page.getByRole('textbox', { name: 'Name', exact: true }).blur()
      await page.waitForTimeout(1_500)
      assert.ok(updates.length > 0)
      assert.ok(updates.every(input => !('systemPrompt' in input || 'speakingStyle' in input || 'instructionsVersion' in input)))
      await capture('settings')
      await section('activity', 'Activity')
      await page.getByTestId('agent-tab-activity').getByRole('heading', { name: 'Conversations', exact: true }).waitFor()
      await capture('activity')
      await section('about', 'About'); await restoreButton.waitFor()
      actor = actors[1]; await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByText('Ask the person who manages this agent to restore the required file.', { exact: true }).waitFor()
      assert.equal(await restoreButton.count(), 0); await capture('reader')
      actor = actors[0]; failRead = true; await page.reload({ waitUntil: 'domcontentloaded' })
      await unavailable.waitFor(); await capture('read-error')
      failRead = false
      await page.getByRole('button', { name: 'Try again', exact: true }).click()
      await restoreButton.waitFor()
      failRestore = true; await restoreButton.click()
      await page.getByRole('alert').getByText('Couldn’t restore this file. Reload the instructions and try again.', { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Dismiss notification', exact: true }).count(), 0,
        'the action owns its inline failure without a second obscuring toast')
      await capture('restore-error')
      failRestore = false; holdRestore = true; await restoreButton.click()
      await page.getByRole('button', { name: 'Restoring…', exact: true }).waitFor(); await capture('restoring')
      holdRestore = false; releaseRestore?.()
      const instructions = page.getByRole('textbox', { name: 'Instructions', exact: true })
      await instructions.waitFor()
      assert.equal(await instructions.inputValue(), 'Use verified sources. Save simulations in Nessie Documents only.')
      await capture('restored')
      await instructions.fill('Use verified sources. Save simulations in Nessie Documents only. Keep source links.')
      await instructions.blur(); await page.waitForTimeout(1_500)
      assert.equal((await readCanonicalAgentCore(prisma, files, coreInput)).systemPrompt,
        'Use verified sources. Save simulations in Nessie Documents only. Keep source links.')
      await capture('published')
      await writeCanonicalAgentCore(prisma, provider, files, { ...coreInput, userId: owner.id, actor: editActor,
        systemPrompt: 'Use verified sources. Save simulations in Nessie Documents only.' })
      await updateAgentRecord(prisma, agentId, editActor, { organizationId, name: 'The Sales Guy' })
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(output, `${label}-manifest.json`), JSON.stringify({ sourceRevision, label,
    baseRevision: '483a1cd044577d389ae346e5b4d22aa60f5e7cab', captures }, null, 2))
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
