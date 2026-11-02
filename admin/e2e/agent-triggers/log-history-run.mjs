import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { openPage, assertNoSidewaysScroll, VIEWPORTS } from './helpers.mjs'
import { documentDetail } from './documents-run.mjs'
import { internalEventDetail } from './internal-events-run.mjs'
import { triggerPage } from './trigger-page-run.mjs'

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
        const marker = (number) => kind === 'trigger'
          ? page.locator(`time[datetime="${new Date(Date.UTC(2026, 9, 13, 9, 0, number - 1)).toISOString()}"]:visible`)
          : page.getByText(kind === 'dashboard' ? `Moved widget ${number}` : `Saved preference ${number}`, { exact: true })
        const next = page.getByRole('button', { name: 'Next page', exact: true }).first()
        await next.waitFor()
        await marker(1).waitFor()
        await next.click()
        await marker(26).waitFor()
        assert.equal(await marker(1).count(), 0)
        await page.getByRole('button', { name: 'Previous page', exact: true }).first().click()
        await marker(1).waitFor()
        const sizes = page.getByRole('combobox', { name: 'Items per page' })
        await sizes.first().selectOption('10')
        await next.click()
        await marker(11).waitFor()
        await page.getByRole('button', { name: 'Previous page', exact: true }).first().click()
        await marker(1).waitFor()
        await next.click()
        await marker(11).waitFor()
        await page.reload()
        await marker(1).waitFor()
        await page.getByRole('combobox', { name: 'Items per page' }).first().waitFor()
        assert.equal(await page.getByRole('combobox', { name: 'Items per page' }).first().inputValue(), '10',
          `${kind}: a fresh mount restores the chosen size`)
        await next.click()
        await marker(11).waitFor()
        const reads = await page.evaluate(() => window.__agentTriggersFixture.reads)
        assert.ok(reads.filter(path => /\/(history|versions|memories)\?/.test(path))
          .every(path => [10, 25, 50, 100].includes(Number(new URL(path, page.url()).searchParams.get('limit')))),
        `${kind}: each list fetch carries a supported bounded size`)
        if (kind === 'trigger') assert.equal(await page.getByRole('table', { name: 'Recent deliveries' }).count(), 1)
        if (kind === 'memory') {
          assert.equal(await page.getByText('Learned memory 1', { exact: true }).count(), 1, 'saved page is independent of learned page')
          await page.screenshot({ path: resolve(output, `memory-personal-${name}.png`) })
          await page.getByRole('tab', { name: 'Shared with the team', exact: true }).click()
          await page.waitForFunction(() => document.querySelectorAll('button[aria-label="Next page"]').length === 1)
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
    await documentDetail(browser, { name, options })
    await internalEventDetail(browser, { name, options })
    await triggerPage(browser, { name, options })
    console.log(`Existing document/event/ticket detail ${name}: outcomes and author/owner controls passed`)
  }
  console.log(`Log history evidence: ${output}`)
} finally { await browser?.close(); await stopProcess(server) }
