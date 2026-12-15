import assert from 'node:assert/strict'
import { fixtureDraftId, evidenceFileIds, evidenceFileBodies, evidenceTicketId } from './fixtures.mjs'
import { inspectFinancePrivacy } from '../clients-finance/privacy.mjs'

export const ticketEvidenceJourney = async ({ page, fixture, adminUrl, take, privacySource }) => {
  await page.goto(adminUrl + '/finance/live/drafts/' + fixtureDraftId + '?tab=files')
  const open = page.getByRole('button', { name: 'Choose existing file', exact: true })
  const viewer = page.getByTestId('attachment-viewer')
  const link = viewer.getByRole('button', { name: 'Link this file', exact: true })
  const row = n => page.getByRole('button', { name: 'Preview file same-evidence.txt (text/plain, '
    + Buffer.byteLength(evidenceFileBodies[n]) + ' bytes)', exact: true })
  const chooseTicket = async () => {
    await open.click()
    await page.getByRole('button', { name: 'Choose a ticket', exact: true }).click()
    await page.getByRole('dialog', { name: 'Choose a ticket' }).getByRole('textbox').fill('Supporting')
    await page.getByRole('option', { name: /Supporting work evidence/ }).click()
    await row(1).waitFor()
  }
  const saved = async action => {
    const response = page.waitForResponse(result => result.request().method() === 'PUT'
      && new URL(result.url()).pathname === '/api/v1/finance/drafts/' + fixtureDraftId)
    await action(); await response
    await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  }
  const preview = async n => {
    await row(n).click()
    await viewer.getByText(evidenceFileBodies[n], { exact: true }).waitFor()
    await link.waitFor({ state: 'visible' }); assert.equal(await link.isEnabled(), true)
    assert.equal(fixture.evidenceByteReads.at(-1).id, evidenceFileIds[n])
    assert.equal(fixture.evidenceByteReads.at(-1).linked, false)
    await inspectFinancePrivacy(page, privacySource,
      ['Supporting work evidence', 'same-evidence.txt', evidenceFileBodies[n]])
  }
  for (const n of [0, 1]) {
    await chooseTicket()
    if (n === 0) await take('evidence-current-source-files', row(n))
    await preview(n)
    await take('evidence-preview-exact-file-' + (n + 1), viewer)
    if (n === 1) {
      fixture.denyEvidenceSelection(true)
      await link.click()
      const denied = viewer.getByText('This file is no longer available to you. Open the source to check access, or choose another file.',
        { exact: true })
      await denied.waitFor(); await take('evidence-selection-denied', denied)
      assert.equal(fixture.rows.get(fixtureDraftId).content.evidence.length, 0)
      assert.equal(await viewer.getByRole('button', { name: 'Open source', exact: true }).isVisible(), true)
      fixture.denyEvidenceSelection(false)
    }
    // Activate the actual focused control with the keyboard at both configured viewports.
    await link.focus(); await saved(() => page.keyboard.press('Enter'))
    await viewer.waitFor({ state: 'detached' })
    assert.deepEqual(fixture.rows.get(fixtureDraftId).content.evidence,
      [{ attachmentId: evidenceFileIds[n], purpose: 'supporting' }])
    const accepted = fixture.evidenceQueries.at(-1)
    assert.deepEqual(accepted.attachmentIds, [evidenceFileIds[n]])
    assert.equal(accepted.page, 0); assert.equal(accepted.search, '')
    await page.getByText('Source: Supporting work evidence', { exact: true }).waitFor()
    await take('evidence-linked-exact-file-' + (n + 1), page.getByText('same-evidence.txt', { exact: true }))
    await page.getByRole('button', { name: 'Preview file', exact: true }).click()
    await viewer.getByText(evidenceFileBodies[n], { exact: true }).waitFor()
    assert.equal(fixture.evidenceByteReads.at(-1).id, evidenceFileIds[n])
    assert.equal(fixture.evidenceByteReads.at(-1).linked, true)
    await inspectFinancePrivacy(page, privacySource, ['same-evidence.txt', evidenceFileBodies[n]])
    await take('evidence-reopened-exact-file-' + (n + 1), viewer)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      viewer.getByRole('button', { name: 'Download same-evidence.txt', exact: true }).click(),
    ])
    const chunks = []
    for await (const chunk of await download.createReadStream()) chunks.push(chunk)
    assert.equal(Buffer.concat(chunks).toString('utf8'), evidenceFileBodies[n])
    await page.keyboard.press('Escape'); await viewer.waitFor({ state: 'detached' })
    await saved(() => page.getByRole('button', { name: 'Remove link', exact: true }).click())
    assert.equal(fixture.rows.get(fixtureDraftId).content.evidence.length, 0)
  }
  // The original human source is available from the picker, including projectless tickets.
  await chooseTicket()
  await page.getByRole('button', { name: 'Open source', exact: true }).click()
  const sourceTitle = page.locator('input[value="Supporting work evidence"]')
  await sourceTitle.waitFor()
  assert.equal(fixture.rows.get(fixtureDraftId).content.evidence.length, 0)
  await page.keyboard.press('Escape')
  await sourceTitle.waitFor({ state: 'hidden' })
  // Covering the draft can retire its old evidence selection. Use the editor's picker to select it again.
  if (!await row(1).isVisible()) await chooseTicket()
  await row(1).waitFor()
  await preview(1); fixture.holdEvidenceSelection()
  await link.click(); await fixture.waitForEvidenceSelection()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await viewer.waitFor({ state: 'hidden' })
  await page.getByRole('dialog', { name: 'Choose an existing file', exact: true }).waitFor({ state: 'hidden' })
  fixture.releaseEvidenceSelection()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await open.waitFor()
  assert.equal(await row(1).count(), 0)
  assert.equal(fixture.rows.get(fixtureDraftId).content.evidence.length, 0, 'A hidden late selection must never link')
  await take('evidence-selection-retired-after-hidden', open)
  // A byte response arriving after hidden retirement must not recreate its private portal.
  await chooseTicket(); fixture.holdEvidenceBytes(); await row(0).click(); await fixture.waitForEvidenceBytes()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await viewer.waitFor({ state: 'detached' }); fixture.releaseEvidenceBytes()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await open.waitFor(); assert.equal(await viewer.count(), 0)
  await inspectFinancePrivacy(page, privacySource, ['same-evidence.txt', ...evidenceFileBodies])
  // A mismatched canonical holder cannot expose a filename or produce a link.
  fixture.mismatchEvidenceSource(true)
  await open.click(); await page.getByRole('button', { name: 'Choose a ticket', exact: true }).click()
  await page.getByRole('dialog', { name: 'Choose a ticket' }).getByRole('textbox').fill('Supporting')
  await page.getByRole('option', { name: /Supporting work evidence/ }).click()
  await page.getByText(/^Files could not be loaded\.(?:\s*Retry)?$/).waitFor()
  assert.equal(await row(0).count(), 0); assert.equal(await viewer.count(), 0)
  assert.equal(fixture.rows.get(fixtureDraftId).content.evidence.length, 0)
  await take('evidence-source-mismatch', page.getByText(/^Files could not be loaded\.(?:\s*Retry)?$/))
  await page.keyboard.press('Escape'); fixture.mismatchEvidenceSource(false)
  // Independent original-source ACL withdrawal between directory and preview excludes the candidate.
  await chooseTicket(); fixture.denyEvidenceSource(true); await row(0).click()
  await page.getByText('This file is no longer available to you. Open the source to check access, or choose another file.',
    { exact: true }).waitFor()
  assert.equal(await viewer.count(), 0)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  // Renewal can retire the entire covered picker. In either state, the withdrawn file and source must be gone.
  await row(0).waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Open source', exact: true }).waitFor({ state: 'detached' })
  assert.equal(await viewer.count(), 0)
  await page.keyboard.press('Escape'); fixture.denyEvidenceSource(false)
  assert.equal(fixture.rows.get(fixtureDraftId).content.evidence.length, 0)
  assert.ok(fixture.evidenceByteReads.every(read => read.id && read.requestId && read.id !== evidenceTicketId))
}
