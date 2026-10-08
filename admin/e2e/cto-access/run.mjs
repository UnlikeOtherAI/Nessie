import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { openScenario, VIEWPORTS, assertNoSidewaysScroll } from '../deepcrm-tools/helpers.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/cto-access')
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  for (const viewport of VIEWPORTS) {
    for (const [viewer, systemAdmin] of [['member', false], ['owner', false], ['owner', true]]) {
      const label = `${viewer}-${systemAdmin ? 'system-admin' : 'ordinary'}-${viewport.width}`
      const { page, close } = await openScenario(browser, viewport,
        `scenario=access&viewer=${viewer}&teams=0&system-admin=${systemAdmin ? '1' : '0'}`)
      try {
        await page.getByRole('heading', { name: 'Tools and apps', exact: true }).waitFor()
        if (systemAdmin) {
          await page.getByTestId('agent-check-access').click()
          await page.getByRole('dialog', { name: 'Check access' }).waitFor()
        } else {
          await page.getByRole('link', { name: 'Open connected accounts' }).waitFor()
          await page.waitForTimeout(500)
          assert.equal(await page.getByTestId('agent-check-access').count(), 0)
          assert.equal(await page.getByTestId('check-access').count(), 0)
          assert.equal(await page.getByRole('link', { name: 'Open Computers' }).getAttribute('href'), '/admin/computers')
          assert.equal(await page.getByRole('link', { name: 'Open research' }).getAttribute('href'), '/admin/apps/deep-water?tab=agents')
        }
        await assertNoSidewaysScroll(page, label)
        await page.screenshot({ path: resolve(output, `${label}.png`), fullPage: true })
        console.log(`ok ${label}`)
      } finally { await close(label) }
    }
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
console.log(`Access diagnostic visibility passed; screenshots: ${output}`)
