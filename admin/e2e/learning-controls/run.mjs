import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installMockApi, id } from './mock-api.mjs'

const output = process.env.LEARNING_E2E_OUTPUT ?? resolve(REPO_ROOT, 'e2e/screenshots/learning-controls')
await mkdir(output, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const results = []
let activePage
try {
  const served = await fetch(ADMIN_URL).then(r => r.text())
  assert.ok(served.includes('@vite/client'), 'Use this checkout’s live Vite server')
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const state = await installMockApi(context)
    const page = await context.newPage()
    activePage = page
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(15000)
    page.setDefaultNavigationTimeout(120000)
    const home = `${ADMIN_URL}/e2e/learning-controls/index.html`
    await page.goto(home)
    await page.getByText('Agent documents doorway').waitFor()
    const memory = number => page.getByTestId('learning-memory-' + id(number)).getByRole('button').first()
    await page.getByRole('tab', { name: 'Memories', exact: true }).click()
    await memory(10).waitFor()
    assert.equal(await page.getByText('Shared catalogue procedure', { exact: true }).count(), 0)
    assert.equal(await page.getByText('Later personal catalogue procedure', { exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Load more', exact: true }).click()
    await memory(40).waitFor()
    assert.ok(state.calls.some(call => call.path.endsWith('/inventory') && call.body.cursor === id(31)))
    await page.screenshot({ path: resolve(output, `${width}-pagination.png`), fullPage: true })
    await memory(10).click()
    await page.getByTestId('learning-revision').getByText('FINAL SECTION — do not truncate.').waitFor()
    await page.screenshot({ path: resolve(output, `${width}-inspection.png`), fullPage: true })
    await page.getByRole('button', { name: 'Edit memory', exact: true }).click()
    const editor = page.getByRole('textbox', { name: 'Markdown source' })
    await editor.fill('# Updated candidate\n\nAll replacement instructions retained.')
    state.staleEdit = true
    await page.getByRole('button', { name: 'Save new version' }).click()
    await page.getByRole('dialog').getByRole('alert').waitFor()
    assert.match(await editor.inputValue(), /replacement instructions/)
    const dialogBox = await page.getByRole('dialog').boundingBox()
    assert.ok(dialogBox && dialogBox.x >= 0 && dialogBox.x + dialogBox.width <= width, 'Dialog exceeds viewport')
    await page.screenshot({ path: resolve(output, `${width}-stale-edit.png`), fullPage: true })
    state.staleEdit = false
    await page.getByRole('button', { name: 'Save new version' }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.getByTestId('learning-revision').getByText('Draft', { exact: true }).waitFor()
    assert.equal(state.active, id(11), 'UI must not request activation while saving a candidate')
    assert.equal(state.calls.filter(call => call.path.endsWith('/activate')).length, 0)
    const revokedReads = () => state.calls.filter(call => call.path.endsWith('/materialise')
      && call.body.revisionId === id(31)).length
    const before = revokedReads()
    const unavailable = page.getByTestId('learning-memory-' + id(30))
    await unavailable.getByRole('button', { name: 'Forget', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Forget', exact: true }).click()
    await unavailable.waitFor({ state: 'hidden' })
    assert.equal(revokedReads(), before)
    assert.ok(state.calls.some(call => call.path.endsWith('/forget') && call.body.recordId === id(30)))
    await page.getByRole('tab', { name: 'Shared', exact: true }).click()
    await memory(20).waitFor()
    assert.equal(await page.getByText('Personal catalogue procedure', { exact: true }).count(), 0)
    assert.match(page.url(), /memoryScope=shared/)
    await page.reload()
    await memory(20).click()
    await page.getByRole('button', { name: 'Edit memory', exact: true }).waitFor()
    await page.getByRole('switch', { name: 'Semantic memory search' }).click()
    await page.waitForFunction(() => !document.querySelector('input[aria-label="Search memories"]')?.disabled)
    assert.equal(state.calls.filter(call => call.path.endsWith('/discover')).length, 0, 'Discovery requires a submitted query and consent')
    await page.getByRole('textbox', { name: 'Search memories' }).fill('   ')
    await page.getByRole('button', { name: 'Search memories', exact: true }).click()
    assert.equal(state.calls.filter(call => call.path.endsWith('/discover')).length, 0, 'Empty search must use inventory')
    await page.getByRole('textbox', { name: 'Search memories' }).fill('catalogue')
    await page.getByRole('button', { name: 'Search memories', exact: true }).click()
    await page.getByRole('button', { name: /Shared catalogue procedure/ }).waitFor()
    assert.ok(state.calls.some(call => call.path.endsWith('/discover') && call.body.query === 'catalogue'))
    assert.equal(state.configurations.shared.processorId, 'jina')
    assert.equal(state.configurations.shared.teamId, id(4))
    assert.equal(state.configurations.personal.processorId, null)
    assert.equal(state.configurations.personal.teamId, id(4))
    for (const [code, message] of [
      ['ready', 'Remember.ninja can read and save memories as you.'],
      ['learning_setup_required', 'Remember.ninja needs to be paired with this Nessie.'],
      ['learning_authority_denied', 'This account is not allowed to read and save memories'],
      ['learning_authority_unavailable', 'Remember.ninja could not be reached.'],
    ]) {
      state.connection = code
      await page.getByRole('button', { name: 'Check connection' }).click()
      await page.getByText(message, { exact: false }).waitFor()
    }
    await page.screenshot({ path: resolve(output, `${width}-shared-outage.png`), fullPage: true })
    await page.getByRole('tab', { name: 'Personal', exact: true }).click()
    await memory(10).click()
    await page.getByRole('button', { name: 'Edit memory', exact: true }).click()
    state.selectedTeam = id(6); state.externalTeam = 'uoa-team-b'
    await page.evaluate(({ teamId }) => window.dispatchEvent(new CustomEvent('learning-fixture-session', {
      detail: { user: { id: '00000000-0000-4000-8000-000000000001', email: 'fixture@example.invalid',
        displayName: 'Fixture', roleIds: ['admin'] }, session: { sessionId: 'fixture', issuedAt: '2026-09-30T00:00:00Z' },
      context: { organizationId: '00000000-0000-4000-8000-000000000002',
        projectId: '00000000-0000-4000-8000-000000000003', teamId, bootstrapMode: false },
      auth: { providerId: 'uoa', providerType: 'oidc', autoRedirectToSso: false } },
    })), { teamId: id(6) })
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await memory(50).waitFor()
    assert.equal(await page.getByTestId('learning-revision').count(), 0, 'Old selected body survives the Team change')
    assert.equal(await page.getByText('All replacement instructions retained.').count(), 0)
    await memory(50).click()
    await page.getByTestId('learning-revision').getByText('Other team private procedure', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `${width}-personal-team-switch.png`), fullPage: true })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Page overflows horizontally')
    // Tabs replace history: Back leaves the host, rather than replaying scope changes.
    state.selectedTeam = id(4); state.externalTeam = 'uoa-team-different-from-local-uuid'
    await page.goto(`${home}?landing=before`)
    await page.goto(`${home}?learningView=memories`)
    await page.getByRole('tab', { name: 'Shared', exact: true }).click()
    await page.goBack()
    assert.match(page.url(), /landing=before/)
    assert.deepEqual(errors, [])
    assert.deepEqual(state.errors, [])
    assert.ok(state.calls.filter(call => call.path.endsWith('/discover')).every(call => ['personal', 'shared'].includes(call.body.scope)))
    results.push({ width, passed: true, checks: ['scopes', 'pagination', 'inspection', 'candidate', 'stale-edit', 'source-free-forget',
      'reload-back', 'connection-status', 'processor-consent', 'personal-team-switch', 'overflow'], authority: 'network fixture; backend authority separately tested' })
    await context.close()
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results))
} catch (error) {
  await activePage?.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }).catch(() => undefined)
  throw error
} finally { await browser.close(); await stopProcess(admin) }
