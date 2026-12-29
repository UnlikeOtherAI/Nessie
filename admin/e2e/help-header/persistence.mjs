import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_PORT, ADMIN_ROOT, ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { openChatDoorway } from '../site-agent-pilot/header-doorway.mjs'

const server = await createServer({ root: ADMIN_ROOT, server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
  resolve: { alias: {
    '@nessie/client-core': resolve(REPO_ROOT, 'packages/client-core/src/index.ts'),
    '@nessie/schemas': resolve(REPO_ROOT, 'packages/schemas/src/index.ts'),
    '@nessie/executor-protocol': resolve(REPO_ROOT, 'executor/packages/protocol/src'),
    '@unlikeotherai/billing-statement-protocol': resolve(REPO_ROOT, 'packages/billing-statement-protocol/src/index.ts'),
  } },
  optimizeDeps: { entries: ['e2e/help-header/persistence.html'] } })
let browser
try {
  await server.listen()
  assert.ok((await (await fetch(`${ADMIN_URL}/e2e/help-header/persistence.html`)).text()).includes('@vite/client'))
  if (process.argv.includes('--serve')) {
    console.log(`Drawer fixture ready at ${ADMIN_URL}/e2e/help-header/persistence.html`)
    await new Promise(() => undefined)
  }
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
    const fixture = await (await fetch(`${ADMIN_URL}/e2e/help-header/persistence.html`)).text()
    await context.route(`${ADMIN_URL}/**`, route => route.request().resourceType() === 'document'
      ? route.fulfill({ contentType: 'text/html', body: fixture }) : route.fallback())
    await page.goto(`${ADMIN_URL}/admin/agents/71000000-0000-4000-8000-000000000005`)
    const panel = page.getByTestId('help-rail')
    const rail = panel.filter({ visible: true })
    const selected = label => rail.getByRole('tab', { name: label, exact: true, selected: true }).waitFor()
    const expectComputersHelp = async () => {
      await selected('Help')
      assert.equal(new URL(page.url()).pathname, '/admin/computers')
      await rail.getByText('Computers guidance', { exact: true }).waitFor()
      assert.equal(await rail.getByRole('tab', { name: 'Design Assistant', exact: true }).count(), 0)
    }
    const go = async name => {
      // A phone's modal drawer covers navigation; Escape closes it through the
      // real overlay before choosing a page, then the header reopens it.
      if (width === 390 && await rail.count()) {
        await page.keyboard.press('Escape')
        await panel.waitFor({ state: 'hidden' })
      }
      await page.getByRole('link', { name, exact: true }).click()
    }
    const open = () => openChatDoorway(page, { hasHelp: true, mode: null })
    await page.getByRole('heading', { name: 'Agent designer', level: 1, exact: true }).waitFor().catch(async error => {
      console.error(await page.locator('body').innerText())
      throw error
    })
    assert.equal(await rail.count(), 0)
    await open()
    await selected('Design Assistant')
    await page.getByRole('textbox', { name: 'Design request' }).fill('Keep my design draft')
    await go('Computers')
    if (width === 390) await open()
    await selected('Assistant')
    await go('Agent designer')
    if (width === 390) await open()
    await selected('Assistant')
    await rail.getByRole('tab', { name: 'Help', exact: true }).click()
    await go('Computers')
    if (width === 390) await open()
    await expectComputersHelp()
    await go('Agent designer')
    if (width === 390) await open()
    await selected('Help')
    await rail.getByRole('button', { name: 'Hide help', exact: true }).click()
    await panel.waitFor({ state: 'hidden' })
    await go('Computers')
    assert.equal(await rail.count(), 0)
    await open()
    await expectComputersHelp()
    await page.reload()
    await expectComputersHelp()
    await rail.getByRole('tab', { name: 'Assistant', exact: true }).click()
    await go('Agent designer')
    if (width === 390) await open()
    await selected('Assistant')
    await rail.getByRole('button', { name: 'Hide help', exact: true }).click()
    await panel.waitFor({ state: 'hidden' })
    await open()
    await selected('Assistant')
    await go('Projects')
    if (width === 390) await openChatDoorway(page, { hasHelp: false })
    await rail.waitFor()
    await rail.getByRole('button', { name: 'Close', exact: true }).click()
    await panel.waitFor({ state: 'hidden' })
    await go('Computers')
    assert.equal(await rail.count(), 0)
    await page.reload()
    await page.getByRole('heading', { name: 'Computers', level: 1, exact: true }).waitFor()
    assert.equal(await rail.count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`Passed shared drawer navigation, mode, dismissal and reload at ${width}px`)
  }
} finally { await browser?.close(); await server.close() }
