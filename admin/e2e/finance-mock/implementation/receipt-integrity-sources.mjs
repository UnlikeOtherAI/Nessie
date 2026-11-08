import assert from 'node:assert/strict'

export const receiptIntegritySources = async ({ page, width, base, start, openOffice, tab, menu, click,
  node, wait, data, capture, download, observations }) => {
  const field = name => page.getByLabel(name, { exact: true }).and(page.locator(':not([inert] *)'))
  const select = async files => {
    await page.locator('input[type=file]').setInputFiles(files)
    await page.getByText('Checking selected files…', { exact: true }).waitFor({ state: 'hidden' })
  }
  const buffer = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 560
    const context = canvas.getContext('2d'); context.fillStyle = 'white'; context.fillRect(0, 0, 480, 560)
    context.fillStyle = '#14243b'; context.font = '28px sans-serif'; context.fillText('Retained replacement', 30, 65)
    context.font = '20px sans-serif'; context.fillText('RECEIPT-INTEGRITY-03', 30, 120)
    context.fillText('Total GBP 120.00', 30, 210)
    return canvas.toDataURL('image/png').split(',')[1]
  }), 'base64')
  const file = { name: 'Actual-replacement.png', mimeType: 'image/png', buffer }
  await start(); await openOffice(); await click('Open original'); await wait('receipt_source')
  await click('Replace original'); await wait('upload'); await click('Replace original')
  assert.equal((await data()).records.receipts.byId.office.sourceId, 'office-original')
  await select([file]); await click('Cancel'); await wait('receipt_source')
  assert.deepEqual((await data()).records.receipts.intake.fileDrafts, {})
  await click('Replace original'); await select([file]); await click('Replace original'); await wait('receipt_processing')
  const sourceId = (await data()).records.receipts.byId.office.sourceId
  await click('Check outcome'); await wait('receipt_review'); await menu('Receipts'); await tab('Duplicates')
  await node('section_465'); await wait('duplicate_compare'); await capture('duplicate-comparison-replaced')
  if (base) {
    assert.equal(await page.locator('[data-finance-node^="receipt-original-open:"]').count(), 0)
    observations.push({ finding: 'PF01-004', width, observed: 'Replacement retained; comparison still fixed SVG; no original doorway' })
  } else {
    assert.equal(await page.locator('[data-finance-node="image_468"]').count(), 0)
    await download('comparison-replacement.png', () => node(`receipt-original-download:office:${sourceId}`), buffer)
    await node(`receipt-original-open:office:${sourceId}`); await wait('receipt_source')
    const address = await page.evaluate(async () => {
      const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
      const { receiptNavigationPath } = await import('/src/components/features/finance/receipt-route.ts')
      let path; updateFinanceMock(current => { path = receiptNavigationPath('receipt_source', current); return current }); return path
    })
    assert.match(address, new RegExp(`receipt=office&source=${sourceId}`))
    await click('View original')
    const viewer = page.getByRole('dialog').filter({ has: page.getByRole('img') })
    await viewer.waitFor(); await page.getByRole('img').filter({ visible: true }).first().waitFor()
    await capture('replacement-viewer')
    await page.keyboard.press('Escape'); await wait('receipt_source')
    await download('source-replacement.png', () => click('Download original'), buffer)
    await click('Return to details'); await wait('duplicate_compare')
    await node('receipt-original-open:office:office-original'); await wait('receipt_source')
    await download('older-authored.svg', () => click('Download original'))
    await click('Next page'); await wait('receipt_source_2')
    assert.equal(await page.getByRole('button', { name: 'Download original', exact: true }).count(), 0)
    await capture('older-original-missing-page')
    await click('Previous page'); await wait('receipt_source')
    assert.equal((await data()).records.receipts.byId.office.sourceId, sourceId)
    await click('Return to details'); await wait('duplicate_compare')
    // The current WebMCP SDK must expose and dispatch these actual controls.
    const inspect = () => page.evaluate(() => window.__financeNativeTools.get('nessie_site_agent.page_inspect')
      .execute({}, { signal: new AbortController().signal }))
    await page.waitForFunction(() => window.__financeNativeTools?.has('nessie_site_agent.page_inspect'))
    let controls = await inspect(); assert.equal(controls.status, 'observed')
    const keep = controls.value.controls.find(control => control.name === 'Keep one document')
    assert.ok(keep)
    assert.ok(controls.value.controls.some(control => control.name === 'View original'))
    assert.ok(controls.value.controls.some(control => control.name === 'Download original'))
    const stale = keep.ref
    await node(`receipt-original-open:office:${sourceId}`); await wait('receipt_source')
    const refused = await page.evaluate(ref => window.__financeNativeTools.get('nessie_site_agent.page_fill')
      .execute({ fields: [{ ref, value: 'First upload' }] }, { signal: new AbortController().signal }), stale)
    assert.equal(refused.status, 'failed')
    await click('Return to details'); await wait('duplicate_compare')
    controls = await inspect(); assert.equal(controls.status, 'observed')
    assert.ok(controls.value.controls.some(control => control.name === 'Keep one document'))
  }
  await field('Keep one document').selectOption('Email copy')
  await click('Continue'); await wait('duplicate_confirm'); await click('Change selection'); await wait('duplicate_compare')
  assert.equal((await data()).records.receipts.duplicate.kind, 'pending')
  await click('Continue'); await click('Confirm duplicate'); await wait('receipt_duplicate')
  assert.equal((await data()).records.receipts.byId.office.status, 'Duplicate')
  await capture('retained-alternate-duplicate')
  if (!base) {
    await node(`receipt-original-open:office:${sourceId}`); await wait('receipt_source')
    await download('alternate-after-decision.png', () => click('Download original'), buffer)
    await click('Replace original'); await wait('upload'); await select([file]); await click('Cancel')
    await wait('receipt_source'); await download('alternate-after-cancel.png', () => click('Download original'), buffer)
    await click('Return to details'); await wait('receipt_duplicate')
    await click('View comparison'); await click('Keep both as separate purchases'); await wait('duplicate_separate')
    await field('Reason').fill('Separate purchases reviewed')
    await click('Back to comparison'); await wait('duplicate_compare')
    assert.equal((await data()).records.receipts.duplicate.kind, 'duplicate')
    await click('Keep both as separate purchases'); await field('Reason').fill('Separate purchases reviewed')
    await node('button_486')
    assert.equal((await data()).records.receipts.duplicate.kind, 'separate')
    await menu('Receipts'); await field('Search receipts').fill('first upload')
    await page.getByRole('row').filter({ hasText: 'first upload' }).click(); await wait('receipt_review')
    await node(`receipt-original-open:office:${sourceId}`); await wait('receipt_source')
    await download('original-after-keep-separate.png', () => click('Download original'), buffer)
  }
  await start(); await click('Add receipts'); await wait('upload')
  await select([file, { name: 'bad.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }])
  await click('Keep selected files'); await wait('upload_invalid')
  await click('Choose files again'); await wait('upload')
  assert.equal((await data()).records.receipts.intake.fileDrafts['upload:batch'].choices.length, 2)
  await click('Keep selected files'); await wait('upload_invalid'); await page.keyboard.press('Escape')
  assert.equal((await data()).records.receipts.intake.fileDrafts['upload:batch'].choices.length, 2)
  await click('Cancel'); await wait('receipts')
  const remaining = (await data()).records.receipts.intake.fileDrafts
  if (base) {
    assert.equal(remaining['upload:batch'].choices.length, 2)
    observations.push({ finding: 'Group05-upload-invalid-cancel', width, observed: 'Explicit Cancel retains upload:batch File references' })
  } else assert.deepEqual(remaining, {})
}
