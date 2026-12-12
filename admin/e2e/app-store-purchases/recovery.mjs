import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = process.env.CREDIT_NOTICE_EVIDENCE_DIR
  ?? resolve(homedir(), '.nessie/testing/credit-notice')
await mkdir(evidence, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    for (const authority of ['org-admin', 'team-admin', 'member']) {
      const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height: 844 } })
      try {
        await context.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
        const page = await context.newPage()
        await page.goto(`${ADMIN_URL}/e2e/app-store-purchases/index.html?shell=web&authority=${authority}`)
        const notice = page.getByTestId('billing-recovery')
        await notice.getByText('We’ve run out of tokens, so we can’t process AI requests right now. Please top up to continue.',
          { exact: true }).waitFor()
        if (authority === 'org-admin') {
          assert.equal(await notice.getByRole('link', { name: 'Go to billing', exact: true }).getAttribute('href'),
            '/admin/billing')
        } else {
          await notice.getByText('Please contact your team admin to resolve the issue.', { exact: true }).waitFor()
          assert.equal(await notice.getByRole('link').count(), 0)
          assert.equal(await notice.getByRole('button').count(), 0)
        }
        await notice.screenshot({ path: resolve(evidence, `${authority}-${width}.png`) })
        console.log(`Credit notice: ${authority} at ${width}px passed`)
      } finally { await context.close() }
    }
  }
} finally {
  await browser.close()
  await stopProcess(server)
}
