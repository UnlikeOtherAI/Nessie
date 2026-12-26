import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

process.env.NESSIE_AGENT_EMAIL_E2E_FIXTURE = '1'
const id = '55555555-5555-4555-8555-555555555555'
const fileId = '66666666-6666-4666-8666-666666666666'
const output = process.env.AGENT_EMAIL_SCREENSHOT_DIR ?? resolve(homedir(), '.nessie/testing/agent-email-finish')
await mkdir(output, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await fetch(ADMIN_URL).then(response => response.text())).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    for (const action of ['Send', 'Cancel', 'unavailable', 'attachments']) {
      const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height: 844 } })
      const page = await context.newPage(), errors = [], unexpected = [], resolutions = []
      let status = 'pending'
      page.on('pageerror', error => errors.push(String(error)))
      await context.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname
        const respond = data => route.fulfill({ json: { data } })
        if (path === `/api/v1/workflows/approvals/${id}`) return respond({
          id, action: 'tool.invoke', toolName: 'email_send', status, agentId: null, context: {},
        })
        if (path === `/api/v1/comms/agent-email/approvals/${id}/draft`) {
          if (action === 'unavailable') return route.fulfill({ status: 404,
            json: { error: { code: 'NOT_FOUND', message: 'Draft unavailable.' } } })
          return respond({ approvalId: id, mailboxAddress: 'research@design.acme.nessie.works',
            to: ['jane@example.org'], cc: ['review@example.org'], bcc: [], subject: 'Workshop dates',
            text: 'Thursday is available. Please confirm your preferred time.',
            status: 'pending', expiresAt: '2099-10-13T12:00:00.000Z', externalDisclosureSources: [],
            ...(action === 'attachments' ? { attachments: [{ kind: 'file', id: fileId, name: 'review.txt',
              contentType: 'text/plain', sizeBytes: '8', downloadUrl: `/api/attachments/${fileId}`,
              thumbnailUrl: null, width: null, height: null, fetch: null }] } : {}) })
        }
        if (path === `/api/attachments/${fileId}`) {
          assert.equal(route.request().headers().authorization, 'Bearer agent-email-fixture')
          return route.fulfill({ contentType: 'text/plain', body: 'reviewed' })
        }
        if (path === `/api/v1/workflows/approvals/${id}/resolve` && route.request().method() === 'POST') {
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
      await page.getByText('The email is ready for review. Choose Send or Cancel.').waitFor()
      await card.getByRole('button', { name: 'Cancel', exact: true }).waitFor()
      if (action === 'unavailable') {
        await card.getByText('The complete email can no longer be read. It cannot be approved.').waitFor()
        assert.equal(await card.getByRole('button', { name: 'Send email', exact: true }).isDisabled(), true)
      } else {
        await card.getByRole('textbox', { name: 'Subject', exact: true }).waitFor()
        assert.equal(await card.getByRole('textbox', { name: 'Subject', exact: true }).inputValue(), 'Workshop dates')
        assert.equal(await card.getByRole('textbox', { name: 'To', exact: true }).inputValue(), 'jane@example.org')
        assert.equal(await card.getByRole('textbox', { name: 'Message', exact: true }).inputValue(),
          'Thursday is available. Please confirm your preferred time.')
      }
      assert.ok(!((await card.innerText()).includes('email_send')), 'No raw tool id in the review')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page overflow')
      if (action === 'attachments') {
        const file = card.getByTestId('comms-attachment-file')
        await file.getByRole('button', { name: 'View review.txt', exact: true }).click()
        const viewer = page.getByTestId('attachment-viewer')
        await viewer.getByText('reviewed', { exact: true }).waitFor()
        await page.screenshot({ path: resolve(output, `hosted-review-preview-${width}.png`), fullPage: true })
        await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
        await viewer.waitFor({ state: 'detached' })
        await file.getByRole('button', { name: 'View review.txt', exact: true }).click()
        const [download] = await Promise.all([page.waitForEvent('download'),
          viewer.getByRole('button', { name: 'Download review.txt', exact: true }).click()])
        assert.equal(download.suggestedFilename(), 'review.txt')
        const downloaded = resolve(output, `hosted-review-download-${width}.txt`)
        await download.saveAs(downloaded)
        assert.equal(await readFile(downloaded, 'utf8'), 'reviewed')
        await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
      }
      await page.screenshot({ path: resolve(output, `hosted-review-${action.toLowerCase()}-${width}.png`), fullPage: true })
      const send = action === 'Send' || action === 'attachments'
      await card.getByRole('button', { name: send ? 'Send email' : 'Cancel', exact: true }).click()
      await card.waitFor({ state: 'detached' })
      const record = page.getByTestId('approval-gate')
      await record.getByText(send ? 'Action approved' : 'Rejected', { exact: true }).waitFor()
      // A link back to the conversation may stay; nothing on the card can answer it again.
      assert.equal(await record.getByRole('button', { name: /^(Send email|Send|Cancel|Approve)$/ }).count(), 0,
        'An answered card asks nothing')
      if (!send) {
        await page.getByTestId('hosted-review-notice').waitFor({ state: 'detached' })
        await page.screenshot({ path: resolve(output, `hosted-review-cancelled-${action}-${width}.png`),
          fullPage: true })
      }
      assert.ok(!(await page.locator('body').innerText()).includes('email_send'))
      assert.deepEqual(resolutions, [{ resolution: send ? 'approved' : 'rejected' }])
      assert.deepEqual(unexpected, [], 'Only draft reads and the existing resolution endpoint')
      assert.deepEqual(errors, [])
      await context.close()
    }
  }
  console.log(`Hosted Send/Cancel passed at desktop and phone widths. Screenshots: ${output}`)
} finally {
  await browser?.close()
  await stopProcess(admin)
}
