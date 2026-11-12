import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/ticket-delegation')
const capture = process.argv.includes('--capture')
if (capture) await mkdir(output, { recursive: true })
process.env.NESSIE_TASK_DIALOG_E2E_FIXTURE = '1'
const admin = await startAdmin({ reuseExisting: process.env.NAV_E2E_REUSE_SERVER === '1' })
const browser = await launchBrowser()
try {
  for (const width of [1024, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 954 }, deviceScaleFactor: 2, hasTouch: width === 390,
    })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await context.route('**/api/**', (route) => route.fulfill({ status: 401, contentType: 'application/json',
      body: '{"error":{"code":"UNAUTHORIZED","message":"signed out"}}' }))
    await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=details&delegated=1`, { waitUntil: 'domcontentloaded' })
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    await dialog.getByTestId('delegated-ticket-work').waitFor()
    assert.match(await dialog.getByTestId('delegated-ticket-work').innerText(), /Ondřej Rafaj ★/)
    assert.match(await dialog.getByTestId('delegated-ticket-work').innerText(), /working/i)
    assert.equal(await dialog.getByRole('link', { name: /Open .*work thread/ }).count(), 0)
    assert.equal(await dialog.getByTestId('ticket-work-reminder').count(), 0)
    const attribution = dialog.getByTestId('delegated-ticket-work').getByRole('button', { name: 'Ondřej Rafaj ★ (delegated)' })
    if (width === 390) await attribution.tap()
    else await attribution.click()
    await page.getByRole('tooltip').waitFor()
    assert.match(await page.getByRole('tooltip').innerText(), /delegated this work.*stay private/)
    await page.screenshot({ path: resolve(output, `delegated-explanation-${width}.png`), fullPage: true })
    await page.keyboard.press('Escape')
    await page.getByRole('tooltip').waitFor({ state: 'hidden' })
    await attribution.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('tooltip').waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('tooltip').waitFor({ state: 'hidden' })
    await dialog.getByTestId('ticket-work-history').locator('summary').click()
    assert.match(await dialog.getByTestId('ticket-work-history').innerText(), /Ondřej Rafaj ★/)
    const comments = dialog.locator('[data-comment-id]')
    await comments.first().waitFor()
    assert.match(await comments.nth(1).innerText(), /Ondřej Rafaj ★/)
    assert.equal(await comments.nth(1).locator('[title="30000000-0000-4000-8000-000000000001"]').count(), 0)
    const overflow = await dialog.evaluate((node) => node.scrollWidth - node.clientWidth)
    assert.ok(overflow <= 1, `dialog overflows by ${overflow}px`)
    if (capture) await page.screenshot({ path: resolve(output, `delegated-ticket-${width}.png`), fullPage: true })
    await comments.nth(1).scrollIntoViewIfNeeded()
    if (capture) await page.screenshot({ path: resolve(output, `delegated-comment-${width}.png`), fullPage: true })
    const title = dialog.getByRole('textbox', { name: 'Title' })
    await title.fill('A colleague clarified the public ticket title')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.waitForFunction(() => window.taskDialogCalls.some((call) => call.method === 'PATCH'))
    const calls = await page.evaluate(() => window.taskDialogCalls)
    assert.ok(!calls.some((call) => call.path.endsWith('/assign')), 'saving other fields preserves the private assignment')
    const patch = calls.find((call) => call.method === 'PATCH')
    assert.equal(calls.filter((call) => call.method === 'PATCH').length, 1, 'blur and Save share one write')
    assert.equal(patch.body.title, 'A colleague clarified the public ticket title')
    assert.ok(!('assigneeUserId' in patch.body) && !('assigneeAgentId' in patch.body))
    assert.deepEqual(errors, [])
    await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=card&delegated=1`)
    const dot = page.getByTestId('ticket-work-card-dot')
    await dot.waitFor()
    assert.match(await dot.getByRole('button').getAttribute('aria-label'), /Ondřej Rafaj ★ \(delegated\)/)
    assert.match(await page.locator('body').innerText(), /Ondřej Rafaj ★/)
    if (capture) await page.screenshot({ path: resolve(output, `delegated-card-${width}.png`), fullPage: true })
    await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=details&work=active`)
    const ownerWork = page.getByTestId('ticket-work-chip')
    await ownerWork.waitFor()
    assert.match(await ownerWork.innerText(), /Perf agent/)
    await ownerWork.getByRole('link', { name: /work thread/ }).waitFor()
    assert.equal(await ownerWork.getByRole('link', { name: /work thread/ }).count(), 1)
    if (capture) await page.screenshot({ path: resolve(output, `owner-work-${width}.png`), fullPage: true })
    await context.close()
  }
  console.log('Delegated owner identity, work/history/comment privacy, unchanged-assignment saves and 1024/390 rendering passed.')
} finally {
  await browser.close()
  if (process.env.NAV_E2E_KEEP_SERVERS !== '1') await stopProcess(admin)
}
