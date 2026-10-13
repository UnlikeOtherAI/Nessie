import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { openPage, assertNoSidewaysScroll, VIEWPORTS } from './helpers.mjs'

const output = process.env.NESSIE_LOG_HISTORY_EVIDENCE_DIR
  || resolve(homedir(), '.local/share/nessie/testing/log-history-pagination', new Date().toISOString().replaceAll(/[:.]/g, '-'))
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  browser = await launchBrowser()
  for (const { name, options } of VIEWPORTS) {
    for (const [kind, scenario] of [['trigger', 'page&history=long'], ['dashboard', 'log-dashboard'], ['memory', 'log-memory']]) {
      const { context, errors, page } = await openPage(browser, options, scenario)
      try {
        const next = page.getByRole('button', { name: 'Next page', exact: true }).first()
        await next.waitFor()
        await page.getByText(kind === 'trigger' ? 'Delivery 1' : kind === 'dashboard' ? 'Moved widget 1' : 'Saved preference 1',
          { exact: true }).waitFor()
        await next.click()
        await page.getByText(kind === 'trigger' ? 'Delivery 26' : kind === 'dashboard' ? 'Moved widget 26' : 'Saved preference 26',
          { exact: true }).waitFor()
        assert.equal(await page.getByText(kind === 'trigger' ? 'Delivery 1' : kind === 'dashboard' ? 'Moved widget 1' : 'Saved preference 1',
          { exact: true }).count(), 0)
        await page.getByRole('button', { name: 'Previous page', exact: true }).first().click()
        await page.getByText(kind === 'trigger' ? 'Delivery 1' : kind === 'dashboard' ? 'Moved widget 1' : 'Saved preference 1',
          { exact: true }).waitFor()
        const sizes = page.getByRole('combobox', { name: 'Items per page' })
        await sizes.first().selectOption('10')
        await next.click()
        await page.getByText(kind === 'trigger' ? 'Delivery 11' : kind === 'dashboard' ? 'Moved widget 11' : 'Saved preference 11',
          { exact: true }).waitFor()
        if (kind === 'trigger') assert.equal(await page.getByRole('table', { name: 'Recent deliveries' }).count(), 1)
        if (kind === 'memory') {
          assert.equal(await page.getByText('Learned memory 1', { exact: true }).count(), 1, 'saved page is independent of learned page')
          await page.getByRole('tab', { name: 'Shared', exact: true }).click()
          await page.getByRole('button', { name: 'Next page', exact: true }).first().waitFor()
        }
        await assertNoSidewaysScroll(page, `${kind} ${name}`)
        const footer = page.getByRole('button', { name: 'Next page', exact: true }).first()
        const bounds = await footer.boundingBox()
        assert.ok(bounds && bounds.y + bounds.height <= options.viewport.height, `${kind} ${name}: footer stays in viewport`)
        assert.deepEqual(errors, [])
        await page.screenshot({ path: resolve(output, `${kind}-${name}.png`) })
        console.log(`${kind} ${name}: bounded page replacement, reverse, size and footer passed`)
      } catch (error) {
        await page.screenshot({ path: resolve(output, `${kind}-${name}-failure.png`) })
        throw error
      } finally { await context.close() }
    }
  }
  console.log(`Log history evidence: ${output}`)
} finally { await browser?.close(); await stopProcess(server) }
