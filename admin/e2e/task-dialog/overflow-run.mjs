import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = process.env.NESSIE_TASK_DIALOG_ARTIFACTS_DIR
  ?? resolve(REPO_ROOT, 'e2e/screenshots/task-dialog-overflow')
await mkdir(output, { recursive: true })
process.env.NESSIE_TASK_DIALOG_E2E_FIXTURE = '1'
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  for (const width of [1024, 390, 1280]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 954 }, deviceScaleFactor: 2,
    })
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error(error.message))
    page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
    page.on('requestfailed', (request) => console.error(`${request.url()}: ${request.failure()?.errorText}`))
    await context.route('**/api/**', async (route) => {
      const attachment = new URL(route.request().url()).pathname.startsWith('/api/attachments/')
      await route.fulfill(attachment
        ? { status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' }
        : { status: 401, contentType: 'application/json',
          body: '{"error":{"code":"UNAUTHORIZED","message":"signed out"}}' })
    })
    try {
      await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=details&overflow=1`)
      await page.locator('[data-ready="true"]').waitFor().catch(async (error) => {
        console.error((await page.locator('body').innerText()).slice(0, 2000))
        console.error(admin.output().slice(-6000))
        throw error
      })
      const dialog = page.getByRole('dialog', { name: 'Task details' })
      const documents = dialog.getByTestId('task-documents')
      await documents.waitFor()
      for (const name of ['Upload file', 'New spreadsheet', 'New note']) {
        const action = documents.getByRole('button', { name, exact: true })
        await action.waitFor()
        assert.equal(await action.isEnabled(), true, `${name} remains available`)
      }
      const published = documents.getByRole('button', { name: /Statistics exports:.*Published/ })
      await published.waitFor()
      const documentGeometry = await documents.evaluate((node) => {
        const bounds = node.getBoundingClientRect()
        return {
          overflow: node.scrollWidth > node.clientWidth,
          escaping: [...node.querySelectorAll('button')].filter((button) => {
            const box = button.getBoundingClientRect()
            return box.left < bounds.left - 1 || box.right > bounds.right + 1
          }).map((button) => button.textContent),
        }
      })
      await documents.scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(output, `documents-${width}.png`), fullPage: true })
      assert.equal(documentGeometry.overflow, false, `Documents stays in its column at ${width}px`)
      assert.deepEqual(documentGeometry.escaping, [], 'all actions and document rows stay inside Documents')
      assert.equal(await published.getByText('Published', { exact: true }).isVisible(), true)
      assert.equal(await published.evaluate((button) => {
        const bounds = button.getBoundingClientRect()
        return [...button.children].every((child) => {
          const box = child.getBoundingClientRect()
          return box.left >= bounds.left && box.right <= bounds.right + 1
        })
      }), true, 'the readable status stays beside the contained title')
      assert.equal(await dialog.getByTestId('task-source-issue').getByRole('link', { name: 'Open' })
        .getAttribute('href'), 'https://linear.app/acme/issue/ENG-142')
      assert.equal(await dialog.getByTestId('task-source-issue').getByRole('link', { name: 'Open' })
        .getAttribute('rel'), 'noopener noreferrer')
      assert.equal(await dialog.getByText('Linked to Linear', { exact: false }).count(), 0)
      await dialog.locator('a[href="https://github.com/acme/product/pull/42"]').waitFor()
      assert.equal(await dialog.locator('a[href="https://github.com/acme/product/pull/42"]')
        .getAttribute('rel'), 'noopener noreferrer', 'the original PR retains its safe Open action')
      await dialog.getByTestId('task-description-read').click()
      await dialog.getByRole('textbox', { name: 'Description', exact: true }).waitFor()
      await page.waitForTimeout(400)
      const oldTracks = await page.addStyleTag({
        content: '.task-dialog-head,.task-dialog-meta,.task-dialog-body{grid-template-columns:none!important}',
      })
      await page.screenshot({ path: resolve(output, `ticket-before-${width}.png`), fullPage: true })
      await oldTracks.evaluate((node) => node.remove())
      const geometry = await dialog.evaluate((node) => {
        const body = node.querySelector('.task-dialog-body')
        const meta = node.querySelector('.task-dialog-meta')
        const bodyRect = body.getBoundingClientRect()
        const metaRect = meta.getBoundingClientRect()
        return {
          overflow: node.scrollWidth > node.clientWidth,
          bodyRight: bodyRect.right, metaLeft: metaRect.left,
          sameRow: bodyRect.top < metaRect.bottom && metaRect.top < bodyRect.bottom,
          escapingSections: [...body.children]
            .filter((child) => child.getBoundingClientRect().right > bodyRect.right + 1)
            .map((child) => child.className),
        }
      })
      assert.equal(geometry.overflow, false, `dialog stays inside ${width}px`)
      assert.deepEqual(geometry.escapingSections, [], `left sections stay in their own column at ${width}px`)
      if (geometry.sameRow) assert.ok(geometry.bodyRight <= geometry.metaLeft, 'metadata never overlaps content')
      await page.screenshot({ path: resolve(output, `ticket-${width}.png`), fullPage: true })
      await dialog.getByTestId('task-source-issue').scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(output, `ticket-attachments-${width}.png`), fullPage: true })
      await dialog.getByTestId('task-comment-composer').scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(output, `ticket-comments-${width}.png`), fullPage: true })
      for (const unsafeIssue of ['javascript:alert(1)', 'data:text/html,unsafe']) {
        await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=details&overflow=1`
          + `&unsafeIssue=${encodeURIComponent(unsafeIssue)}`)
        await page.locator('[data-ready="true"]').waitFor()
        await page.getByTestId('task-source-issue').waitFor()
        await page.locator('a[href="https://github.com/acme/product/pull/42"]').waitFor()
        assert.equal(await page.getByTestId('task-source-issue').getByRole('link').count(), 0,
          'an untrusted source scheme never becomes a navigation action')
        assert.equal(await page.locator('a[href="https://github.com/acme/product/pull/42"]').count(), 1,
          'safe PR links remain available')
      }
      await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=viewer&overflow=1`)
      await page.locator('[data-ready="true"]').waitFor()
      // A reader's description is already whole: its table shows without a click.
      await dialog.locator('table').waitFor()
      assert.equal(await dialog.evaluate((node) => node.scrollWidth > node.clientWidth), false,
        'the expanded read-only markdown table stays within the dialog')
      await page.screenshot({ path: resolve(output, `ticket-readonly-${width}.png`), fullPage: true })
      await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=mirrored-readonly&overflow=1`)
      await page.getByTestId('task-source-issue').getByText(
        'Linear owns this task’s status, assignee and title.', { exact: false },
      ).waitFor()
      assert.equal(await page.getByText('Linked to Linear', { exact: false }).count(), 0)
      assert.equal(await dialog.evaluate((node) => node.scrollWidth > node.clientWidth), false,
        'the read-only source warning wraps inside the original issue row')
      await page.getByTestId('task-source-issue').scrollIntoViewIfNeeded()
      await page.screenshot({ path: resolve(output, `ticket-source-readonly-${width}.png`), fullPage: true })
      console.log(`ok ticket overflow ${width}×${width === 390 ? 844 : 954}`)
    } finally { await context.close() }
  }
  for (const width of [1220, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 954 }, deviceScaleFactor: 2 })
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error(error.message))
    await context.route('**/api/**', (route) => route.fulfill({ status: 401,
      contentType: 'application/json', body: '{"error":{"code":"UNAUTHORIZED"}}' }))
    try {
      await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=documents`)
      const reader = page.getByTestId('agent-document-reader')
      const title = reader.locator('h1.kb-document-title')
      await title.waitFor().catch(async (error) => {
        console.error((await page.locator('body').innerText()).slice(0, 2000))
        throw error
      })
      const oldTitle = await page.addStyleTag({ content: '.kb-document-title{font-size:4rem!important}' })
      await page.screenshot({ path: resolve(output, `document-before-${width}.png`), fullPage: true })
      await oldTitle.evaluate((node) => node.remove())
      assert.ok(await title.evaluate((node) => parseFloat(getComputedStyle(node).fontSize) <= 32),
        'an embedded reader sizes its title to its own width')
      assert.equal(await page.getByText('Loading documents…', { exact: true }).count(), 0,
        'a loaded agent space never waits for the disabled organization root')
      assert.equal(await reader.evaluate((node) => node.scrollWidth > node.clientWidth), false)
      await page.screenshot({ path: resolve(output, `document-${width}.png`), fullPage: true })
      console.log(`ok private document reader ${width}×954`)
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
console.log(`Ticket layout proof: ${output}`)
