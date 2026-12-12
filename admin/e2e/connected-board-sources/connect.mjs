import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_PORT } from '../navigation/lib/config.mjs'
import { createConnectedBoardSourceFixtures, ids } from './fixtures.mjs'

const before = process.env.SOURCE_SETTINGS_BEFORE === '1'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.artifacts', before ? 'before' : 'after')
await mkdir(root, { recursive: true })
for (const name of ['desktop', 'phone']) {
  const fixtures = createConnectedBoardSourceFixtures()
  let connected = false
  let rejectKey = true
  let showExisting = false
  let attached
  const route = async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const json = (data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
    if (path === '/api/v1/integrations/apps/github') return json({
      agentsWithAccess: [], aliases: [], appSource: 'nessie', authMethod: 'oauth', canEditTransport: false,
      capabilities: { tools: [] }, categories: ['development'], connectionCount: 0, connections: [],
      displayName: 'GitHub', distribution: 'builtin', documentationUrl: null, featured: false, featuredOrder: null,
      iconUrl: null, id: ids.connection, locked: false, longDescription: 'GitHub issues and projects.',
      managedByIntegration: false, name: 'github', primaryCategory: 'development', promptCount: null,
      repositoryUrl: null, resourceCount: null, setupSurface: {
        kind: 'project_sources', provider: 'github', label: 'Connect to a board',
      }, shortDescription: 'GitHub issues and projects.', slug: 'github', state: 'available',
      availableForNewConnections: true, tags: [], toolCount: 0, trustLevel: 'nessie', vendor: 'GitHub',
      websiteUrl: null, locks: [], lockScopes: [], canLock: false,
    })
    if (path === '/api/v1/tasks/board-sources/providers') return json([{
      provider: 'github', methods: ['api_key'], apiKeyForm: {
        fields: [{ key: 'token', label: 'Personal access token', kind: 'secret' }],
        createUrl: 'https://github.com/settings/tokens', createLabel: 'GitHub token settings',
      },
    }])
    if (path === '/api/v1/tasks/board-sources/connections') return json(connected ? [{
      id: ids.connection, provider: 'github', status: 'active', isOwnedByViewer: true,
      externalAccountId: 'alex-github',
    }] : [])
    if (path.endsWith('/github/api-key')) {
      if (rejectKey) { rejectKey = false; return route.fulfill({ status: 400, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'BAD_REQUEST', message: 'The token was rejected.' } }) }) }
      connected = true
      return json({ connectionId: ids.connection })
    }
    if (path.endsWith('/containers')) return json([{
      key: 'github:repo', label: 'UnlikeOtherAI/product', container: { kind: 'repository', owner: 'UnlikeOtherAI', repo: 'product' },
    }])
    if (path === `/api/v1/tasks/projects/${ids.project}/sources` && request.method() === 'GET'
      && !showExisting && !new URL(request.url()).searchParams.get('boardId')) return json([])
    if (path === `/api/v1/tasks/projects/${ids.project}/sources` && request.method() === 'POST') {
      attached = request.postDataJSON()
      return json(fixtures.attachRepository(attached))
    }
    return fixtures.respond(route, request)
  }
  const browser = await launchBrowser()
  const context = await openViewportContext(browser, { name, route, token: 'source-settings-e2e' })
  const { page, errors } = await context.newPage()
  const shot = async (state) => {
    await page.waitForTimeout(600)
    await page.screenshot({ path: resolve(root, `${name}-${state}.png`), fullPage: true })
  }
  try {
    const url = `http://localhost:${ADMIN_PORT}`
    await page.goto(url + '/admin/apps/github?tab=connect')
    await page.getByRole('button', { name: 'Connect to a board', exact: true }).click()
    await page.getByRole('button', { name: before ? 'UnlikeOtherAI QA' : 'UnlikeOtherAI QA local work', exact: true }).waitFor()
    await shot('apps-boards')
    if (process.env.SOURCE_SETTINGS_APPS_ONLY === '1') continue
    if (!before) {
      await page.getByRole('button', { name: 'UnlikeOtherAI QA local work', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Connect GitHub with a token', exact: true }).waitFor()
      assert.ok(page.url().includes('/boards/' + ids.localBoard + '/settings'))
    }
    await page.goto(url + '/projects/' + ids.project + '/settings')
    await page.locator('input[value="UnlikeOtherAI QA"]').waitFor()
    if (!before) assert.equal(await page.getByRole('tab', { name: 'Connected sources', exact: true }).count(), 0)
    await shot('project-settings')
    if (before) {
      showExisting = true
      await page.goto(url + '/projects/' + ids.project + '/settings?section=sources&source=' + ids.source)
      await page.getByRole('button', { name: 'Linear · UnlikeOtherAI QA Linear product delivery' }).waitFor()
      await shot('existing-source')
      showExisting = false
    }
    await page.goto(before
      ? `${url}/projects/${ids.project}/settings?section=sources`
      : `${url}/projects/${ids.project}/boards/${ids.localBoard}/settings?tab=sources`)
    await page.getByRole('button', { name: 'Connect a source', exact: true }).waitFor()
    await shot('sources')
    await page.getByRole('button', { name: 'Connect a source', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: before ? 'GitHub with a key…' : 'Connect GitHub with a token', exact: true }).waitFor()
    if (!before) assert.equal(await dialog.getByLabel('Destination board').count(), 0)
    await shot('connect')
    await dialog.getByRole('button', { name: before ? 'GitHub with a key…' : 'Connect GitHub with a token', exact: true }).click()
    await dialog.getByLabel('Personal access token').fill('fixture-token')
    await shot('credentials')
    if (before) continue
    await dialog.getByRole('button', { name: 'Connect GitHub', exact: true }).click()
    await dialog.getByText('Could not use that key', { exact: true }).waitFor()
    assert.equal(await page.getByText('Something went wrong', { exact: true }).count(), 0)
    await dialog.getByRole('button', { name: 'Connect GitHub', exact: true }).click()
    await dialog.getByLabel('What to bring in').selectOption('github:repo')
    assert.equal(await dialog.getByLabel('Personal access token').count(), 0, 'credentials leave the dialog after connecting')
    await page.getByRole('button', { name: 'Add source', exact: true }).waitFor()
    await shot('repository')
    await dialog.getByRole('button', { name: 'Add source', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(attached.boardId, ids.localBoard)
    assert.equal(attached.connectionId, ids.connection)
    assert.equal(attached.container.repo, 'product')
    await page.getByRole('button', { name: 'GitHub · UnlikeOtherAI/product', exact: true }).click()
    assert.equal(await page.getByRole('radiogroup', { name: 'Write mode' })
      .getByRole('radio', { name: 'Read & write', exact: true }).getAttribute('aria-checked'), 'true')
    const openBoard = page.getByRole('button', { name: 'Open board', exact: true })
      .or(page.getByRole('link', { name: 'Open board', exact: true }))
    await openBoard.click()
    await page.locator('[data-kanban-column]').first().waitFor()
    assert.equal(await page.locator('[data-kanban-column]').count(), 3)
    const names = await page.locator('[data-kanban-column]').evaluateAll(columns =>
      columns.map(column => column.innerText.split('\n')[0]))
    assert.deepEqual(names, ['OPEN', 'IN PROGRESS', 'CLOSED'])
    if (name === 'phone') await page.locator('[data-kanban-column]').nth(1).scrollIntoViewIfNeeded()
    await shot('repository-board')
    // Existing alert links resolve the original source's board.
    await page.goto(url + '/projects/' + ids.project + '/settings?section=sources&source=' + ids.source)
    await page.waitForURL('**/boards/' + ids.board + '/settings?tab=sources&source=' + ids.source)
    await page.getByRole('button', { name: 'Linear · UnlikeOtherAI QA Linear product delivery' }).waitFor()
    await shot('existing-source')
    assert.deepEqual(errors, [])
    console.log(`${name}: inline GitHub setup, rejected token recovery, repository selection, automatic workflow columns and board attachment passed`)
  } catch (error) { console.error(await page.locator('body').innerText()); await shot('failure'); throw error
  } finally { await context.close(); await browser.close() }
}
