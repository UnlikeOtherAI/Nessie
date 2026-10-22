import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

const before = process.argv.includes('--before')
const output = resolve(REPO_ROOT, 'e2e/screenshots/form-validation')
const browser = await launchBrowser()
await mkdir(output, { recursive: true })

const verifyEmail = async (page, dialog, width, scope) => {
  const email = dialog.locator('#invite-email')
  const send = dialog.getByRole('button', { name: 'Send invitation', exact: true })
  const prefix = `${width}-${scope}-invite`
  await page.screenshot({ path: resolve(output, `${prefix}-before-submit.png`) })

  await send.click()
  if (before) {
    assert.equal(await email.evaluate((element) => element.validity.valueMissing), true)
  } else {
    await dialog.getByText('Enter an email address.', { exact: true }).waitFor()
    assert.equal(await email.getAttribute('aria-invalid'), 'true')
    assert.equal(await email.getAttribute('aria-describedby'), 'invite-email-error')
  }
  assert.equal(await page.evaluate(() => window.memberManagementCalls.some((call) => call.method === 'POST')), false)
  await page.screenshot({ path: resolve(output, `${prefix}-email-required.png`) })

  await email.fill('not-an-email')
  await send.click()
  if (before) {
    assert.equal(await email.evaluate((element) => element.validity.typeMismatch), true)
  } else {
    await dialog.getByText('Enter a valid email address.', { exact: true }).waitFor()
    assert.equal(await email.getAttribute('aria-invalid'), 'true')
  }
  assert.equal(await page.evaluate(() => window.memberManagementCalls.some((call) => call.method === 'POST')), false)
  await page.screenshot({ path: resolve(output, `${prefix}-email-invalid.png`) })
}

try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390 })
    await context.route('**/api/auth/me', (route) => route.fulfill({ status: 401 }))
    await context.route('**/api/auth/refresh', (route) => route.fulfill({ status: 401 }))
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))

    await page.goto(`${ADMIN_URL}/e2e/member-management/index.html`)
    await page.getByRole('heading', { name: 'Members', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Invite people', exact: true }).click()
    await page.getByRole('tab', { name: 'Invite by email', exact: true }).click()
    await verifyEmail(page, page.getByRole('dialog'), width, 'team')

    await page.goto(`${ADMIN_URL}/e2e/member-management/index.html?scope=organization`)
    await page.getByRole('heading', { name: 'Members', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Invite people', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Invite someone to Design by email.', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('checkbox').count(), 0)
    await verifyEmail(page, dialog, width, 'organization')
    assert.deepEqual(errors, [])
    await context.close()
  }
} finally {
  await browser.close()
}
