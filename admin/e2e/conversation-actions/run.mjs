import { expectedNotice, original } from './expected-notice.mjs'
import assert from 'node:assert/strict'
import { AgentFailureNoticeKeySchema } from '@nessie/schemas'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'

const directory = resolve(REPO_ROOT, 'e2e/screenshots/conversation-actions')
const VIEWER = '62000000-0000-4000-8000-000000000004'
const me = {
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { bootstrapMode: false, channelId: null, organizationId: '62000000-0000-4000-8000-000000000001',
    projectId: '62000000-0000-4000-8000-000000000002', teamId: '62000000-0000-4000-8000-000000000003' },
  session: { issuedAt: '2026-10-12T00:00:00Z', sessionId: 'session' },
  user: { id: VIEWER, displayName: 'Viewer', email: 'viewer@example.test', roleIds: ['member'] },
}
await mkdir(directory, { recursive: true })
const mixedCases = JSON.parse(await readFile(new URL('./mixed-cases.json', import.meta.url)))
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
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: async text => { window.__copiedNotice = text },
        } })
      })
      const errors = []
      let restartedRun = false
      await context.route('**/api/**', (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/runs/service-recovery-run/restart' && route.request().method() === 'POST') {
          restartedRun = true
          return route.fulfill({ json: { data: { run: { id: 'recovered-run', taskId: 'recovered-task',
            restartOfRunId: 'service-recovery-run', status: 'pending' } } } })
        }
        if (path === '/api/auth/me') return route.fulfill({ json: { data: me } })
        if (path === '/api/shell/boot') return route.fulfill({ json: { data: shellBootFixture(me) } })
        if (path === '/api/projects') return route.fulfill({ json: { data: [] } })
        errors.push(`Unexpected request ${path}`)
        return route.fulfill({ status: 404, json: {} })
      })
      const page = await context.newPage()
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
      await page.goto(`${ADMIN_URL}/e2e/conversation-actions/index.html`, { timeout: 180_000 })
      for (const code of AgentFailureNoticeKeySchema.options) {
        const template = catalog.agentFailure[code === 'work_idle' ? 'work_idle_other' : code]
        const text = template.replace('{{providerDetail}}', '').replace('{{modelDetail}}', '')
          .replace('{{agent}}', 'Maxis').replace('{{subject}}', 'direct model').replace('{{count}}', '30')
        await page.locator(`[data-message-id="${code}"]`).getByText(text, { exact: true }).waitFor().catch(async (error) => {
          throw new Error(`${error.message}\n${errors.join('\n')}\n${await page.locator('body').innerText()}`
            + `\n${admin.output().slice(-6000)}`)
        })
      }
      await page.locator('[data-message-id="authored"]').getByText('Original server message.', { exact: true }).waitFor()
      await page.locator('[data-message-id="invalid_key"]').getByText(catalog.agentFailure.unknown, { exact: true }).waitFor()
      for (const [id, notice] of Object.entries(mixedCases)) {
        const row = page.locator(`[data-message-id="${id}"] .admin-message-markdown`)
        assert.equal(await row.innerText(), expectedNotice(notice, catalog, locale).plain)
        if (width === 390 && ['approval_review_unavailable', 'approval_review_unreliable'].includes(id)) {
          await row.screenshot({ path: resolve(directory, `${locale}-${width}-${id}.png`) })
        }
      }
      await page.locator('[data-message-id="historical"]').getByText('The original English stop suffix.', { exact: true })
        .waitFor()
      await page.locator('[data-message-id="human_notice"]').getByText(original, { exact: true }).waitFor()
      assert.equal(await page.locator('[data-message-id="delegated_notice"] .admin-message-markdown').innerText(),
        expectedNotice({ key: 'cancelled', partial: true }, catalog, locale).plain)
      const mixedRow = page.locator('[data-message-id="budget_token_limit_True"]')
      await mixedRow.hover()
      await mixedRow.getByRole('button', { name: catalog.messageActions.copy, exact: true }).click()
      assert.equal(await page.evaluate(() => window.__copiedNotice),
        expectedNotice(mixedCases.budget_token_limit_True, catalog, locale).markdown)
      await mixedRow.screenshot({ path: resolve(directory, `${locale}-${width}-partial-budget.png`) })
      const noticeText = catalog.agentFailure.local_receipt_missing
      await page.locator('[data-preview]').getByText(noticeText, { exact: true }).waitFor()
      await page.locator('[data-search]').getByText(noticeText, { exact: true }).waitFor()
      const excerpt = noticeText.length <= 140 ? noticeText : `${noticeText.slice(0, 140)}\u2026`
      await page.locator('[data-reference]').getByText(excerpt, { exact: true }).waitFor()
      const row = page.locator('[data-message-id="local_receipt_missing"]')
      await row.hover()
      await row.getByRole('button', { name: catalog.messageActions.copy, exact: true }).click()
      assert.equal(await page.evaluate(() => window.__copiedNotice), noticeText)
      const details = catalog.agentFailure.provider_rejected
        .replace('{{providerDetail}}', ' (openrouter)').replace('{{modelDetail}}', ' `example/model`')
      await page.locator('[data-message-id="provider_details"]').getByText(details.replaceAll('`', ''), { exact: true })
        .waitFor()
      await row.screenshot({ path: resolve(directory, `${locale}-${width}-receipt.png`) })
      await page.locator('[data-message-id="provider_details"]')
        .screenshot({ path: resolve(directory, `${locale}-${width}-provider.png`) })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      const serviceFailure = page.locator('[data-message-id="provider_connection_unavailable"]')
      assert.ok((await serviceFailure.getByTestId('run-restart').boundingBox()).height >= 44)
      await serviceFailure.screenshot({ path: resolve(directory, `${locale}-${width}-service-recovery.png`) })
      await serviceFailure.getByTestId('run-restart').click()
      await page.getByText(catalog.run.restartedTitle, { exact: true }).waitFor()
      assert.equal(restartedRun, true)
      await page.screenshot({ path: resolve(directory, `${locale}-${width}.png`), fullPage: true })
      assert.deepEqual(errors, [])
      const nextLocale = locale === 'cs' ? 'en-GB' : 'cs'
      const nextCatalog = JSON.parse(await readFile(resolve(REPO_ROOT, `admin/src/i18n/locales/${nextLocale}/channels.json`)))
      await page.locator('[data-switch-locale]').click()
      await row.getByText(nextCatalog.agentFailure.local_receipt_missing, { exact: true }).waitFor()
      await page.locator('[data-preview]').getByText(nextCatalog.agentFailure.local_receipt_missing, { exact: true })
        .waitFor()
      await page.locator('[data-search]').getByText(nextCatalog.agentFailure.local_receipt_missing,
        { exact: true }).waitFor()
      const nextText = nextCatalog.agentFailure.local_receipt_missing
      await page.locator('[data-reference]').getByText(nextText.length <= 140 ? nextText : `${nextText.slice(0, 140)}\u2026`,
        { exact: true }).waitFor()
      assert.equal(await mixedRow.locator('.admin-message-markdown').innerText(),
        expectedNotice(mixedCases.budget_token_limit_True, nextCatalog, nextLocale).plain)
      await row.hover()
      await row.getByRole('button', { name: nextCatalog.messageActions.copy, exact: true }).click()
      assert.equal(await page.evaluate(() => window.__copiedNotice), nextCatalog.agentFailure.local_receipt_missing)
      await context.close()
    }
  }
  console.log('Key-only failures: all known causes, seven locales, phone and desktop, previews, copy, live locale change.')
} finally {
  await browser?.close()
  await stopProcess(admin)
}
