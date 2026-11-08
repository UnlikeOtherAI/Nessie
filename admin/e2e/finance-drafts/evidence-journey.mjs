import assert from 'node:assert/strict'
import { fixtureDraftId, evidenceFileIds } from './fixtures.mjs'
import { inspectFinancePrivacy } from '../clients-finance/privacy.mjs'

export const ticketEvidenceJourney = async ({ page, fixture, adminUrl, take, privacySource }) => {
  await page.goto(adminUrl + '/finance/live/drafts/' + fixtureDraftId + '?tab=files')
  const open = page.getByRole('button', { name: 'Choose existing file', exact: true })
  const chooseTicket = async () => {
    await open.click()
    await page.getByRole('button', { name: 'Choose a ticket', exact: true }).click()
    await page.getByRole('option', { name: /Supporting work evidence/ }).click()
    await page.getByRole('button', { name: 'Choose same-evidence.txt (text/plain, 34 bytes)', exact: true }).waitFor()
  }
  await chooseTicket()
  const file = page.getByRole('button', { name: 'Choose same-evidence.txt (text/plain, 34 bytes)', exact: true })
  await take('evidence-current-source-files', file)
  await inspectFinancePrivacy(page, privacySource, ['Supporting work evidence', 'same-evidence.txt'])
  fixture.denyEvidenceSelection(true)
  await file.click()
  const denied = page.getByText('This file is no longer available. Check the source and try again.', { exact: true })
  await denied.waitFor(); await take('evidence-selection-denied', denied)
  assert.equal(fixture.rows.get(fixtureDraftId).content.evidence.length, 0)
  fixture.denyEvidenceSelection(false)
  const save = page.waitForResponse(response => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === '/api/finance/drafts/' + fixtureDraftId)
  await file.click(); await save
  await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  await page.getByText('same-evidence.txt', { exact: true }).waitFor()
  assert.deepEqual(fixture.rows.get(fixtureDraftId).content.evidence,
    [{ attachmentId: evidenceFileIds[1], purpose: 'supporting' }])
  const accepted = fixture.evidenceQueries.at(-1)
  assert.deepEqual(accepted.attachmentIds, [evidenceFileIds[1]])
  assert.equal(accepted.page, 0); assert.equal(accepted.search, '')
  await take('evidence-linked-exact-file', page.getByText('same-evidence.txt', { exact: true }))
  const removal = page.waitForResponse(response => response.request().method() === 'PUT'
    && new URL(response.url()).pathname === '/api/finance/drafts/' + fixtureDraftId)
  await page.getByRole('button', { name: 'Remove link', exact: true }).click(); await removal
  await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  assert.equal(fixture.rows.get(fixtureDraftId).content.evidence.length, 0)
  await chooseTicket(); fixture.holdEvidenceSelection()
  await file.click(); await fixture.waitForEvidenceSelection()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  fixture.releaseEvidenceSelection()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await open.waitFor()
  assert.equal(await file.count(), 0, 'The retired dialog must not reopen with an old selection')
  assert.equal(fixture.rows.get(fixtureDraftId).content.evidence.length, 0,
    'The hidden old selection must not add a link after resuming')
  await take('evidence-selection-retired-after-hidden', open)
  await chooseTicket()
  await take('evidence-source-reopened', file)
  assert.equal(fixture.rows.get(fixtureDraftId).content.evidence.length, 0)
  await page.keyboard.press('Escape')
  await open.waitFor()
}
