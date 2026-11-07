import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { installDocumentFixtures, spaceId, folderId, plainId, projectId,
  agentId, agentSpaceId, agentPageId } from '../document-reader/fixtures.mjs'
import { agents } from '../channel-menu-loading/fixtures.mjs'
import { AgentRecordSchema } from '@nessie/schemas'

const baseline = process.env.CHANNEL_DOC_CACHE_BASELINE === '1'
const output = resolve(process.env.CHANNEL_DOC_CACHE_EVIDENCE_DIR ?? '.artifacts/channel-doc-cache')
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const results = []
try {
  assert((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const width of [1280, 390]) {
    for (const state of (process.env.CHANNEL_DOC_CACHE_CASES ?? 'root,space,project,latest,shared,agent').split(',')) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 1024 })
      await context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204 }))
      const { documentFixture: fixture } = await installDocumentFixtures(context, { projectDocuments: true })
      if (state === 'agent') {
        await context.route('**/api/settings/scoped?*', route => route.fulfill({ json: { data: { settings: [] } } }))
        await context.route('**/api/mcp/tools*', route => route.fulfill({ json: { data: [] } }))
        for (const endpoint of ['tools', 'agents/models*', 'inference/model-profiles*']) {
          await context.route(`**/api/${endpoint}`, route => route.fulfill({ json: { data: [] } }))
        }
        await context.route(`**/api/agents/${agentId}`, route => route.fulfill({ json: {
          data: AgentRecordSchema.parse({ ...agents[0], id: agentId, name: 'Researcher', channelIds: [],
            lastActivityAt: '2026-11-07T10:00:00.000Z', updatedAt: '2026-11-07T10:00:00.000Z' }),
        } }))
        await context.route(`**/api/agents/${agentId}/docs`, route => route.fulfill({ json: { data: {
          space: { ...fixture.visibleSpace, id: agentSpaceId, canRead: true }, coreDocuments: [],
        } } }))
        await context.route(`**/api/agents/${agentId}/model-funding*`, route => route.fulfill({ json: { data: {
          current: null, sharedDefault: null, version: null, canRevoke: false, options: [],
        } } }))
      }
      for (const virtual of ['latest', 'shared-with-me']) await context.route(`**/api/knowledge-base/${virtual}*`, route => {
        const item = fixture.listedPages.find(item => item.id === plainId)
        const row = { ...item, mime: null, sizeBytes: null, indexing: { state: 'not_applicable' }, home: { spaceId,
          spaceName: fixture.visibleSpace.name, rootKind: 'project', projectId, projectName: 'Hotel operations',
          ownerAgentId: null, parentPath: [] }, access: 'edit', sharedAt: item.createdAt, sharedByUserId: item.createdBy }
        return route.fulfill({ json: { data: [row], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      })
      let held = false
      let release
      const barrier = new Promise(resolve => { release = resolve })
      const pending = []
      await context.route('**/api/knowledge-base/**', async route => {
        if (held) { pending.push(new URL(route.request().url()).pathname); await barrier }
        await route.fallback()
      })
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      const errors = []
      page.on('pageerror', error => errors.push(String(error)))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      const path = state === 'root' ? '/knowledge-base?view=columns'
        : state === 'space' ? `/knowledge-base/spaces/${spaceId}?view=tree`
          : state === 'project' ? `/projects/${projectId}/docs/spaces/${spaceId}?view=tree`
            : state === 'agent' ? `/admin/agents/${agentId}?tab=instructions`
              : `/knowledge-base/${state === 'shared' ? 'shared-with-me' : 'latest'}?view=columns`
      const rows = () => (['project', 'agent'].includes(state)
        ? page : page.locator('[data-phone-navigation-layer="current"]'))
        .locator(`[data-finder-row="${state === 'root' ? fixture.otherSpace.id
          : state === 'agent' ? agentPageId : ['space', 'project'].includes(state) ? folderId : plainId}"]:visible`)
      try {
        await page.goto(`${ADMIN_URL}${path}`, { timeout: 120_000 })
        await rows().first().waitFor()
        await page.waitForTimeout(1_200)
        held = true
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.waitForFunction(() => document.querySelector('[data-phone-navigation-layer="current"]'))
        if (baseline) await page.waitForTimeout(800)
        else await rows().first().waitFor()
        if (state === 'agent') {
          await page.getByRole('button', { name: 'Close Agent Designer', exact: true }).click()
          await page.locator('[data-testid="agent-tab-instructions"] [class*="min-h-[360px]"]')
            .last().scrollIntoViewIfNeeded()
          assert.equal(await page.getByText('Read-only', { exact: true }).count(), 0)
        }
        assert(pending.length > 0, 'live knowledge reads remain held')
        const visibleRows = await rows().count()
        if (!baseline) assert(visibleRows > 0, `${state} restores before the live response`)
        if (!baseline && ['space', 'project'].includes(state)) {
          assert.equal(await page.getByText('You can view this folder, but cannot add files.').count(), 0)
          const create = page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true })
          if (await create.count()) assert(await create.first().isDisabled(), 'saved metadata cannot enable creation')
        }
        await page.screenshot({ path: resolve(output, `${state}-${width}.png`), animations: 'disabled' })
        results.push({ state, width, visibleRows, pending: [...pending], errors })
        assert.deepEqual(errors, [])
        release()
        await rows().first().waitFor()
      } catch (error) {
        await writeFile(resolve(output, `failure-${state}-${width}.json`), JSON.stringify(errors, null, 2))
        await page.screenshot({ path: resolve(output, `failure-${state}-${width}.png`), animations: 'disabled' })
        throw error
      } finally { release(); await context.close() }
    }
  }
  await writeFile(resolve(output, process.env.CHANNEL_DOC_CACHE_CASES ? 'results-selected.json' : 'results.json'),
    JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results.map(({ state, width, visibleRows }) => ({ state, width, visibleRows }))))
} finally { await browser.close(); await stopProcess(server) }
