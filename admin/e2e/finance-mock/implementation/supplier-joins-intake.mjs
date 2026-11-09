/** Reach an unassigned, byte-bearing new receipt through the existing intake flow. */
export const chooseSupplierForNewUpload = async ({ page, button, ready, data }) => {
  if (page.viewportSize().width === 390) await button('Finance menu').click()
  await page.getByRole('navigation', { name: 'Finance', exact: true })
    .getByRole('link', { name: 'Receipts', exact: true }).click()
  await ready('receipts')
  await button('Add receipts').click()
  await ready('upload')
  const buffer = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 240; canvas.height = 120
    const context = canvas.getContext('2d')
    context.fillStyle = '#fff'; context.fillRect(0, 0, 240, 120)
    context.fillStyle = '#14243b'; context.font = '20px sans-serif'
    context.fillText('Office supplies', 20, 60)
    return canvas.toDataURL('image/png').split(',')[1]
  }), 'base64')
  await page.locator('input[type="file"]').setInputFiles({ name: 'Office-supplies.png', mimeType: 'image/png', buffer })
  await page.getByText(/Office-supplies\.png ·/).waitFor()
  await button('Keep selected files').click()
  await ready('upload_progress')
  const id = (await data()).records.receipts.intake.batches.at(-1).receiptIds[0]
  await page.locator(`[data-finance-node="receipt-open:${id}"]`).click()
  await ready('receipt_processing')
  await button('Check outcome').click()
  await ready('receipt_review')
  await button('Choose supplier').click()
  await page.locator('[data-finance-node="business-pick-supplier-office"]').click()
  await ready('receipt_review')
  return id
}
