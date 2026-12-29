import { photographReceipt, receiptImage } from './receipt-camera.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export async function verifyReceiptLines(page, width) {
  await page.getByRole('button', { name: 'Receipts', exact: true })
    .or(page.getByRole('link', { name: 'Receipts', exact: true })).first().click()
  await page.getByRole('button', { name: 'Add receipt', exact: true }).click()
  const label = 'Retail receipt ' + width + ' · ' + Date.now()
  const filename = 'retail-receipt-' + width + '.png'
  const encoded = await receiptImage(page, label)
  const bytes = Buffer.from(encoded, 'base64')
  const form = page.locator('main form')
  const photo = form.getByRole('button', { name: 'Take a receipt photo' })
  const original = form.getByLabel(/^Original file/)
  const image = { name: filename, mimeType: 'image/png', buffer: bytes }
  // No typed fields yet. A camera image may be the only copy of this receipt.
  if (width === 390) await photographReceipt(page, image, { whileHidden: true })
  else await original.setInputFiles(image)
  const preview = form.getByRole('img', { name: filename })
  await preview.waitFor()
  const cancel = form.getByRole('button', { name: 'Cancel', exact: true })
  const guard = page.getByRole('dialog')
  await cancel.click()
  await guard.getByRole('button', { name: 'Stay', exact: true }).click()
  await guard.waitFor({ state: 'hidden' })
  await preview.waitFor()
  await cancel.click()
  await guard.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await page.waitForURL(url => url.pathname === '/finance/live/cash/receipts')
  await page.getByRole('button', { name: 'Add receipt', exact: true }).click()
  await original.waitFor()
  assert.equal(await preview.count(), 0)
  await form.getByLabel('Description').fill(label)
  await original.setInputFiles({ ...image, buffer: Buffer.alloc(0) })
  await form.getByRole('alert').filter({ hasText: 'This file is empty.' }).waitFor()
  assert.equal(await form.getByRole('button', { name: 'Add receipt', exact: true }).isEnabled(), false)
  if (width === 390) {
    await photographReceipt(page, image)
  } else {
    assert.equal(await photo.isVisible(), false)
    await original.setInputFiles(image)
  }
  await preview.waitFor()
  assert.ok(await preview.evaluate(async img => { await img.decode(); return img.naturalWidth > 0 }))
  assert.equal(await form.getByLabel('Description').inputValue(), label)
  await form.getByLabel('Currency').selectOption('GBP')
  await form.getByLabel(/^Amount\b/).fill('10.05')
  await form.getByRole('button', { name: 'Add receipt', exact: true }).click()
  await page.waitForURL(url => /^\/finance\/live\/cash\/receipts\/[0-9a-f-]{36}$/.test(url.pathname))
  const record = page.getByRole('button', { name: 'Record expense', exact: true })
  const match = page.getByRole('button', { name: 'Find an existing expense', exact: true })
  await record.waitFor()
  await match.waitFor()
  const addLine = page.getByRole('button', { name: 'Add receipt line', exact: true })
  await addLine.click()
  await record.waitFor({ state: 'hidden' })
  await match.waitFor({ state: 'hidden' })
  await form.getByRole('button', { name: 'Cancel', exact: true }).click()
  await record.waitFor()
  await match.waitFor()
  await addLine.click()
  await page.getByLabel('Tax treatment').selectOption('standard')
  await page.getByLabel('Price on receipt').selectOption('inclusive')
  await page.getByLabel('Description').fill('Retail item')
  await page.getByLabel('Unit price including VAT').fill('10.05')
  await page.getByLabel('Tax rate (%)').fill('20')

  await page.getByRole('button', { name: 'View ' + filename, exact: true }).click()
  const viewer = page.getByTestId('attachment-viewer')
  await viewer.locator('img').waitFor()
  await page.waitForFunction(() => {
    const original = document.querySelector('[data-testid="attachment-viewer"] img')
    return original?.complete && original.naturalWidth > 0
  })
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    viewer.getByRole('button', { name: 'Download ' + filename, exact: true }).click(),
  ])
  const downloaded = await readFile(await download.path())
  // The team's privacy setting can re-encode PNGs to remove metadata. Compare the full decoded image.
  const matchesOriginal = await page.evaluate(async ([selected, stored]) => {
    const load = async base64 => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + base64
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      canvas.getContext('2d').drawImage(img, 0, 0)
      return canvas.toDataURL('image/png')
    }
    return await load(selected) === await load(stored)
  }, [encoded, downloaded.toString('base64')])
  assert.equal(matchesOriginal, true, 'The downloaded original retains every pixel')
  await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
  assert.equal(await page.getByLabel('Unit price including VAT').inputValue(), '10.05')
  await form.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Line total 10.05 GBP', { exact: true }).waitFor()
  await page.reload()
  await page.getByText('Line total 10.05 GBP', { exact: true }).waitFor()
  await page.getByText('Standard VAT · 20% · 1.68 GBP', { exact: true }).waitFor()
  await record.waitFor()
  await match.waitFor()
  await page.getByRole('button', { name: 'Edit lines', exact: true }).click()
  assert.equal(await page.getByLabel('Price on receipt').inputValue(), 'inclusive')
  await form.getByRole('button', { name: 'Cancel', exact: true }).click()
}
