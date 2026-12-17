import assert from 'node:assert/strict'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_LIVE_VERIFICATION_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  for (const [width, height] of [[1280, 800], [390, 844]]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height } })
    try {
      await context.route('**/api/**', route => route.fulfill({ status: 401, body: '{}' }))
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', entry => { if (entry.type() === 'error') console.error(entry.text()) })
      page.on('response', response => {
        if (response.status() >= 400 && response.request().resourceType() === 'script') {
          console.error(`Script request returned ${response.status()} for ${new URL(response.url()).pathname}`)
        }
      })
      await page.goto(`${ADMIN_URL}/e2e/live-verification/index.html`, { timeout: 120_000 })
      await page.getByText('Paused after 3 failures', { exact: true }).waitFor()
      await page.getByText('The scheduled agent run failed.', { exact: true }).waitFor()
      await page.getByText('Live-blocked', { exact: true }).waitFor()
      await page.getByText('Needs a device', { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: /accept without verification/i }).count(), 0)
      await page.getByRole('button', { name: 'Check again' }).click()
      await page.getByText('Delivery options returned HTTP 503.', { exact: true }).waitFor()
      await page.getByText('Live check failed', { exact: true }).waitFor()
      const address = page.getByRole('textbox', { name: 'Deployed site' })
      assert.equal(await address.inputValue(), 'https://staging.example.test')
      await address.fill('http://staging.example.test')
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await page.getByText(/Your last saved settings are still in use/).waitFor()
      await page.getByText('Merge record and tester', { exact: true }).click()
      await page.getByText('Merge not confirmed with the host', { exact: true }).waitFor()
      const pullRequestUrl = 'https://build1.example.test/team/project/pulls/34'
      const mergedSha = 'a'.repeat(40)
      await page.getByRole('textbox', { name: 'Merged Forgejo pull request' }).fill(pullRequestUrl)
      await page.getByRole('textbox', { name: 'Merged commit' }).fill(mergedSha)
      await page.getByRole('button', { name: 'Record merge' }).click()
      await page.getByRole('combobox', { name: 'Writer agent' }).selectOption({ label: 'Implementer' })
      const testers = page.getByRole('combobox', { name: 'Independent tester agent' })
      assert.equal(await testers.getByRole('option', { name: 'Implementer' }).count(), 0)
      await testers.selectOption({ label: 'Independent tester' })
      await page.getByRole('button', { name: 'Assign tester' }).click()
      assert.deepEqual(await page.evaluate(() => window.liveVerificationEdits), [
        { action: 'record_merge', pullRequestUrl, mergedSha },
        { action: 'assign_tester', agentId: '76000000-0000-4000-8000-000000000005',
          writerAgentId: '76000000-0000-4000-8000-000000000004' },
      ])
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: sideways overflow`)
      assert.deepEqual(errors, [])
      console.log(`Live verification and trigger circuit rendered at ${width}px`)
    } catch (error) {
      throw new Error(`Live verification at ${width}px failed. ${admin.output()} ${errors.join('\n')}`, { cause: error })
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
