import assert from 'node:assert/strict'

export async function receiptImage(page, label) {
  return page.evaluate(text => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    context.font = '14px sans-serif'
    context.fillText(text, 4, 20)
    context.fillText('10.05 GBP · VAT 20%', 4, 40)
    return canvas.toDataURL('image/png').split(',')[1]
  }, label)
}

export async function photographReceipt(page, image, { whileHidden = false } = {}) {
  const form = page.locator('main form')
  const photo = form.getByRole('button', { name: 'Take a receipt photo' })
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), photo.click()])
  assert.equal(await picker.element().getAttribute('capture'), 'environment')
  // Phone OS cameras take focus from the page. Exercise Finance's actual renewal listener before delivery.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await form.getByLabel(/^Original file/).waitFor({ state: 'detached' })
  if (whileHidden) await picker.setFiles(image)
  const renewed = !whileHidden && page.waitForResponse(response => response.url().includes('/api/v1/finance/cash?')
    && new URL(response.url()).searchParams.get('area') === 'receipts' && response.status() === 200)
  await page.evaluate(() => {
    delete document.visibilityState
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })
  if (renewed) {
    await renewed
    await picker.setFiles(image)
  }
  await form.getByRole('img', { name: image.name }).waitFor()
  assert.equal(await form.getByLabel(/^Original file/).evaluate(input => input.files[0]?.name), image.name)
}
