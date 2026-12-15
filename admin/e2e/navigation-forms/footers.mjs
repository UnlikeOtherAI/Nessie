import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
const artifacts = resolve('e2e/screenshots/navigation-footers')
await mkdir(artifacts, { recursive: true })
const errors = []
try {
  for (const [width, height] of [[390, 844], [820, 1180], [1440, 1000]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' })
    const page = await context.newPage()
    page.on('pageerror', (error) => { errors.push(String(error)); console.error(error) })
    for (const surface of ['contacts', 'records', 'suggestions', 'todos', 'workflow']) {
      const owning = ['records', 'suggestions'].includes(surface) ? 'contacts' : surface
      const view = surface === 'records' ? '&view=records&team=90000000-0000-4000-8000-000000000902'
        : surface === 'suggestions' ? '&view=suggestions' : ''
      await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=${owning}${view}`)
      const footer = page.locator('.admin-page-footer')
      await page.waitForTimeout(500)
      console.log(surface, width)
      await footer.getByRole('button', { name: 'Next page' }).click()
      const prefix = surface === 'records' ? 'Record' : surface === 'todos' ? 'Todo'
        : surface === 'workflow' ? 'Run' : 'Contact'
      await page.getByText(`${prefix} 26`, { exact: true }).waitFor()
      await footer.getByRole('button', { name: 'Next page' }).click()
      await page.getByText(`${prefix} 51`, { exact: true }).waitFor()
      await footer.getByRole('button', { name: 'Previous page' }).click()
      await page.getByText(`${prefix} 26`, { exact: true }).waitFor()
      await footer.getByRole('button', { name: 'Previous page' }).waitFor({ state: 'visible' })
      await page.waitForTimeout(100)
      assert.ok(new URL(page.url()).searchParams.get(surface === 'workflow' ? 'runs-page' : 'page'))
      await footer.getByRole('button', { name: 'Previous page' }).click()
      await page.getByText(`${prefix} 1`, { exact: true }).waitFor()
      await page.waitForTimeout(100)
      const before = await footer.boundingBox()
      const geometry = await page.evaluate(() => {
        const footer = document.querySelector('.admin-page-footer')
        const scrolling = [...document.querySelectorAll('*')].filter((node) =>
          ['auto', 'scroll'].includes(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight)
        for (const node of scrolling) node.scrollTop = node.scrollHeight
        return { outside: scrolling.every((node) => !node.contains(footer)),
          width: document.documentElement.scrollWidth }
      })
      assert.ok(geometry.outside, `${surface}: footer inside scrolling rows`)
      assert.ok(geometry.width <= width, `${surface}: horizontal overflow`)
      const after = await footer.boundingBox()
      assert.ok(Math.abs(before.y - after.y) < 1, `${surface}: footer moved with rows`)
      assert.ok(Math.abs(after.y + after.height - height) < 2, `${surface}: footer is not at viewport bottom`)
      await page.screenshot({ path: resolve(artifacts, `${surface}-${width}.png`), fullPage: true })
      if (surface === 'suggestions') {
        await page.getByRole('link', { name: 'Contact 1', exact: true }).click()
        assert.match(new URL(page.url()).pathname, /^\/comms\/customers\//)
      } else {
        const row = page.locator(surface === 'todos' ? 'tbody button' : 'tbody a').first()
        if (surface === 'workflow') await page.getByText('Run 1', { exact: true }).click()
        else await row.click()
        assert.match(new URL(page.url()).pathname, surface === 'todos' ? /\/todos\//
          : surface === 'workflow' ? /\/fixture\/run\// : /\/comms\/customers\//)
      }
    }
    await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=security&code=ABCD1234`)
    await page.waitForTimeout(500)
    await page.getByRole('dialog').getByText('Fixture pairing program', { exact: false }).waitFor()
    await page.waitForTimeout(150)
    assert.equal(new URL(page.url()).searchParams.has('code'), false)
    assert.equal(new URL(page.url()).searchParams.get('tab'), 'programs')
    const calls = await page.evaluate(() => window.formsFixture.calls)
    assert.ok(calls.includes('/api/v1/integrations/mcp/agent-access/pending?code=ABCD1234'))
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
    await page.getByRole('tab', { name: 'Active sessions', exact: true }).click()
    assert.equal(new URL(page.url()).searchParams.has('tab'), false)
    await page.getByRole('tab', { name: 'Programs signed in as you', exact: true }).click()
    await page.waitForTimeout(150)
    assert.equal(await page.getByRole('dialog').count(), 0, 'A consumed pairing code must not replay on tab remount')
    await page.evaluate(() => {
      window.navigateFixture(`${location.pathname}?surface=security&code=EFGH5678`)
    })
    await page.getByRole('dialog').getByText('Fixture pairing program', { exact: false }).waitFor()
    assert.ok((await page.evaluate(() => window.formsFixture.calls))
      .includes('/api/v1/integrations/mcp/agent-access/pending?code=EFGH5678'))
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(`Rendered footer checks passed; screenshots: ${artifacts}`)
} finally { await browser.close(); await stopProcess(admin) }
