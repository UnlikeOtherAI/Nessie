import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const directory = resolve(REPO_ROOT, 'e2e/screenshots/conversation-actions')
await mkdir(directory, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.match(await (await fetch(ADMIN_URL)).text(), /@vite\/client/)
  browser = await launchBrowser()
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const catalog = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${locale}/channels.json`)))
    for (const width of [390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale })
      await context.addInitScript((language) => {
        localStorage.setItem('nessie.admin.token', 'expiry-fixture')
        localStorage.setItem('nessie.language', language)
      }, locale)
      const errors = []
      await context.route('**/api/**', (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/auth/me') return route.fulfill({ json: { data: {
          auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
          context: { bootstrapMode: false, channelId: null, organizationId: 'org', projectId: null, teamId: null },
          session: { issuedAt: '2026-10-12T00:00:00Z', sessionId: 'session' },
          user: { id: 'viewer', displayName: 'Viewer', email: 'viewer@example.test', roleIds: ['member'] },
        } } })
        if (path === '/api/projects') return route.fulfill({ json: { data: [] } })
        errors.push(`Unexpected request ${path}`)
        return route.fulfill({ status: 404, json: {} })
      })
      const page = await context.newPage()
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
      await page.goto(`${ADMIN_URL}/e2e/conversation-actions/index.html`, { timeout: 180_000 })
      for (const [code, text] of Object.entries(catalog.localInferenceExpiry)) {
        await page.locator(`[data-message-id="${code}"]`).getByText(text, { exact: true }).waitFor().catch(async (error) => {
          throw new Error(`${error.message}\n${errors.join('\n')}\n${await page.locator('body').innerText()}`
            + `\n${admin.output().slice(-6000)}`)
        })
      }
      await page.locator('[data-message-id="unknown"]').getByText('Original server message.', { exact: true }).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      await page.screenshot({ path: resolve(directory, `${locale}-${width}.png`), fullPage: true })
      assert.deepEqual(errors, [])
      await context.close()
    }
  }
  console.log('Expiry notices: all four causes, seven locales, phone and desktop; unknown metadata preserves the message.')
} finally {
  await browser?.close()
  await stopProcess(admin)
}
