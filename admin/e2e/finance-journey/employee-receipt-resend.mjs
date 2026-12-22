import { photographReceipt, receiptImage } from './receipt-camera.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

/** Exercise a returned form across a real page reload, under separate employee and bookkeeper sessions. */
export async function verifyReturnedReceipt(browser, origin) {
  const employee = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const bookkeeper = await browser.newContext()
  employee.setDefaultTimeout(120_000)
  bookkeeper.setDefaultTimeout(120_000)
  try {
    const page = await employee.newPage()
    const review = await bookkeeper.newPage()
    const capabilities = ['/api/v1/finance/clients/capabilities', '/api/v1/finance/payroll/setup', '/api/v1/finance/access']
      .map(path => page.waitForResponse(response => new URL(response.url()).pathname === path))
    await page.goto(origin + '/api/finance-journey/employee')
    await page.waitForURL(origin + '/finance')
    const finance = page.locator('[data-nessie-finance-navigation]:visible')
    await Promise.all(capabilities)
    assert.equal(await finance.getByRole('link', { name: 'Clients', exact: true }).count(), 0)
    assert.equal(await finance.getByRole('link', { name: 'Finance settings', exact: true }).count(), 0)
    await finance.getByRole('link', { name: 'My pay and expenses', exact: true }).click()
    await page.getByRole('button', { name: 'Add receipt', exact: true }).click()
    const label = 'Site visit ' + randomUUID()
    const corrected = label + ' by train'
    const form = page.locator('main form')
    await photographReceipt(page, { name: 'journey.png', mimeType: 'image/png',
      buffer: Buffer.from(await receiptImage(page, label), 'base64') }, { whileHidden: true })
    await form.getByLabel(/^Original file/).setInputFiles({ name: 'train.pdf', mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n' + label + '\n') })
    await form.getByLabel(/^Description/).fill(label)
    await form.getByLabel(/^Date/).fill('2026-11-10')
    await form.getByLabel(/^Currency/).selectOption('GBP')
    await form.getByLabel(/^Amount/).fill('18.30')
    await form.getByLabel('Who paid?').selectOption('employee')
    await form.getByRole('button', { name: 'Send to bookkeeping' }).click()
    await page.waitForURL(url => /\/finance\/live\/me\/receipts\/[0-9a-f-]{36}$/.test(url.pathname))
    const id = new URL(page.url()).pathname.split('/').pop()

    await review.goto(origin + '/api/finance-journey/start')
    await review.waitForURL(origin + '/finance')
    await review.locator('[data-nessie-finance-navigation]:visible')
      .getByRole('link', { name: 'Finance settings', exact: true }).waitFor()
    await review.goto(origin + '/finance/live/cash/receipts?tab=review&submission=' + id)
    await review.getByRole('button', { name: 'Return for correction' }).click()
    const returnForm = review.locator('main form')
    await returnForm.getByLabel('What needs correcting?').fill('Specify the journey.')
    await returnForm.getByRole('button', { name: 'Return for correction' }).click()
    await returnForm.waitFor({ state: 'detached' })

    await page.reload()
    const description = form.getByLabel(/^Description/)
    await description.fill(corrected)
    await form.getByLabel('Who paid?').focus()
    await page.reload()
    await description.waitFor()
    assert.equal(await description.inputValue(), corrected)
    const request = page.waitForRequest(r => r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/' + id + '/resend'))
    await form.getByRole('button', { name: 'Send to bookkeeping' }).click()
    assert.equal((await request).postDataJSON().facts.label, corrected)
    await page.locator('main dd').filter({ hasText: corrected }).waitFor()
    await review.reload()
    await review.locator('main dd').filter({ hasText: corrected }).waitFor()

    for (const viewer of [page, review]) {
      const history = viewer.locator('main details').filter({ has: viewer.getByText('Previous submissions', { exact: true }) })
      await history.locator('summary').click()
      await history.getByText(label, { exact: true }).waitFor()
      await history.getByText('Specify the journey.', { exact: false }).waitFor()
      await history.locator('summary').click()
    }

    const reviewCount = () => review.evaluate(async () => {
      const response = await fetch('/api/v1/finance/expense-review/count', { headers: {
        Authorization: 'Bearer ' + localStorage.getItem('nessie.admin.token'),
      } })
      return (await response.json()).data.pending
    })
    const pending = await reviewCount()
    assert.ok(pending >= 1)
    const accepted = review.waitForResponse(response => response.request().method() === 'POST'
      && new URL(response.url()).pathname.endsWith('/expense-review/' + id))
    await review.getByRole('button', { name: 'Accept receipt', exact: true }).click()
    const receiptId = (await (await accepted).json()).data.receiptId
    const openReceipt = review.getByRole('button', { name: 'Open receipt', exact: true })
    await openReceipt.waitFor()
    await review.reload()
    await openReceipt.click()
    await review.waitForURL(origin + '/finance/live/cash/receipts/' + receiptId)
    await review.getByText(corrected, { exact: true }).first().waitFor()
    await review.goto(origin + '/finance/live/cash/receipts')
    await review.getByRole('button', { name: `Receipts to check (${pending - 1})`, exact: true }).waitFor()
    const status = await page.evaluate(async () => (await fetch('/api/v1/finance/expense-review/count', {
      headers: { Authorization: 'Bearer ' + localStorage.getItem('nessie.admin.token') },
    })).status)
    assert.equal(status, 403)
    await page.reload()
    await page.locator('main dd').filter({ hasText: corrected }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Open receipt', exact: true }).count(), 0)
  } finally {
    await Promise.all([employee.close(), bookkeeper.close()])
  }
}
