import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

process.env.NESSIE_AGENT_EMAIL_E2E_FIXTURE = '1'
const id = '55555555-5555-4555-8555-555555555555'
const output = process.env.AGENT_EMAIL_SCREENSHOT_DIR ?? resolve(homedir(), '.nessie/testing/agent-email-finish')
await mkdir(output, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    for (const action of ['Send', 'Cancel', 'unavailable']) {
      const context = await browser.newContext({ viewport: { width, height: 844 } })
      const page = await context.newPage(), errors = [], unexpected = [], resolutions = []
      let status = 'pending'
      page.on('pageerror', error => errors.push(String(error)))
      await context.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname
        const respond = data => route.fulfill({ json: { data } })
        if (path === `/api/approvals/${id}`) return respond({
          id, action: 'tool.invoke', toolName: 'email_send', status, agentId: null, context: {},
        })
        if (path === `/api/agent-email/approvals/${id}/draft`) {
          if (action === 'unavailable') return route.fulfill({ status: 404,
            json: { error: { code: 'NOT_FOUND', message: 'Draft unavailable.' } } })
          return respond({ approvalId: id, mailboxAddress: 'research@design.acme.nessie.works',
            to: ['jane@example.org'], cc: ['review@example.org'], bcc: [], subject: 'Workshop dates',
            text: 'Thursday is available. Please confirm your preferred time.',
            status: 'pending', expiresAt: '2099-10-13T12:00:00.000Z', externalDisclosureSources: [] })
        }
        if (path === `/api/approvals/${id}/resolve` && route.request().method() === 'POST') {
          const body = route.request().postDataJSON()
          resolutions.push(body)
          status = body.resolution
          return respond({ id, status })
        }
        unexpected.push(`${route.request().method()} ${path}`)
        return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Unexpected request.' } } })
      })
      await page.goto(`${ADMIN_URL}/e2e/agent-email/index.html?review`, { waitUntil: 'domcontentloaded' })
      const card = page.getByTestId('clients-mail-approval-form')
      await card.waitFor()
      await card.getByRole('button', { name: 'Cancel', exact: true }).waitFor()
      if (action === 'unavailable') {
        await card.getByText('The complete email can no longer be read. It cannot be approved.').waitFor()
        assert.equal(await card.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true)
      } else {
        await card.getByRole('textbox', { name: 'Subject', exact: true }).waitFor()
        assert.equal(await card.getByRole('textbox', { name: 'Subject', exact: true }).inputValue(), 'Workshop dates')
        assert.equal(await card.getByRole('textbox', { name: 'To', exact: true }).inputValue(), 'jane@example.org')
        assert.equal(await card.getByRole('textbox', { name: 'Message', exact: true }).inputValue(),
          'Thursday is available. Please confirm your preferred time.')
      }
      assert.ok(!((await card.innerText()).includes('email_send')), 'No raw tool id in the review')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page overflow')
      await page.screenshot({ path: resolve(output, `hosted-review-${action.toLowerCase()}-${width}.png`), fullPage: true })
      await card.getByRole('button', { name: action === 'Send' ? 'Send' : 'Cancel', exact: true }).click()
      await card.waitFor({ state: 'detached' })
      assert.deepEqual(resolutions, [{ resolution: action === 'Send' ? 'approved' : 'rejected' }])
      assert.deepEqual(unexpected, [], 'Only draft reads and the existing resolution endpoint')
      assert.deepEqual(errors, [])
      await context.close()
    }
  }
  console.log(`Hosted Send/Cancel passed at desktop and phone widths. Screenshots: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
