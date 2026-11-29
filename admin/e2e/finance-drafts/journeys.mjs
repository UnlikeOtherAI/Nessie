import assert from 'node:assert/strict'
import { fixtureDraftId } from './fixtures.mjs'
export const chooseDraftTab = async (page, name) => {
  const tab = page.getByRole('tab', { name, exact: true })
  const collapsed = page.getByRole('button', { name: 'Invoice draft', exact: true })
  await tab.or(collapsed).waitFor()
  if (await tab.isVisible()) return tab.click()
  await collapsed.click(); await page.getByRole('option', { name, exact: true }).click()
}
export const mainDraftJourney = async ({ page, fixture, adminUrl, take }) => {
  const retained = [...fixture.rows]
  fixture.rows.clear()
  await page.goto(adminUrl + '/finance/live/drafts')
  await take('empty-inventory', page.getByText('No invoice drafts yet. Create an invoice draft to begin.', { exact: true }))
  for (const [id, record] of retained) fixture.rows.set(id, record)
  await page.goto(adminUrl + '/finance')
  const button = page.getByRole('button', { name: 'Invoice drafts', exact: true })
  const menuLink = page.getByRole('link', { name: 'Invoice drafts', exact: true })
  await button.or(menuLink).first().waitFor()
  const drafts = await button.isVisible() ? button : menuLink.first()
  await take('finance-home', drafts)
  await drafts.click()
  await page.getByRole('button', { name: 'Resume draft', exact: true }).first().waitFor()
  await take('inventory', page.getByText('Retained legal debtor', { exact: true }))
  await page.getByRole('button', { name: 'Resume draft', exact: true }).first().click()
  await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first().waitFor()
  assert.ok(page.url().includes(fixtureDraftId))
  await take('retained-editor', page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first())
  await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first().fill('Accepted historic correction')
  await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  await page.reload()
  await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first().waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first().inputValue(),
    'Accepted historic correction')
  fixture.setBusinessName('Current renamed CRM business')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.getByText('Current Clients record: Current renamed CRM business', { exact: true }).waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first().inputValue(),
    'Accepted historic correction')
  await take('historic-vs-current', page.getByText('Current Clients record: Current renamed CRM business', { exact: true }))
  await page.getByRole('button', { name: 'Copy current name to this draft', exact: true }).first().click()
  await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  await chooseDraftTab(page, 'Lines')
  await page.getByRole('button', { name: 'Add line', exact: true }).click()
  await page.getByRole('textbox', { name: 'Description', exact: true }).fill('práce za říjen, pls')
  await page.getByRole('textbox', { name: 'Quantity', exact: true }).fill('1')
  await page.getByRole('textbox', { name: 'Unit price', exact: true }).fill('12,50')
  await page.getByText(/Not saved. Fix the highlighted fields/).waitFor()
  await page.reload()
  await page.getByRole('textbox', { name: 'Unit price', exact: true }).waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'Unit price', exact: true }).inputValue(), '12,50')
  await chooseDraftTab(page, 'Document')
  await page.getByRole('button', { name: 'Go to first error', exact: true }).click()
  const price = page.getByRole('textbox', { name: 'Unit price', exact: true })
  await page.waitForFunction(id => document.activeElement?.id === id, await price.getAttribute('id'))
  assert.equal(await price.getAttribute('aria-invalid'), 'true')
  const errorId = await price.getAttribute('aria-describedby')
  assert.ok(errorId)
  assert.match(await page.locator('[id="' + errorId + '"]').innerText(), /Use a dot for decimals/)
  assert.equal(await page.getByRole('textbox', { name: 'Discount (%)', exact: true }).getAttribute('aria-invalid'), 'true')
  assert.equal(await page.getByRole('combobox', { name: 'Tax calculation', exact: true }).getAttribute('aria-invalid'), 'true')
  await take('invalid-line-preserved', price)
  await page.getByRole('textbox', { name: 'Unit price', exact: true }).fill('120')
  await page.getByRole('textbox', { name: 'Discount (%)', exact: true }).fill('0')
  await page.getByRole('combobox', { name: 'Tax calculation', exact: true }).selectOption('none')
  await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  // Finance re-entry still works when all current CRM reads are denied.
  fixture.setFailure('denied'); fixture.setCapabilitiesState('denied')
  await page.goto(adminUrl + '/finance/live/drafts')
  await page.getByRole('button', { name: 'Resume draft', exact: true }).first().click()
  await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first().waitFor()
  assert.equal(await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first().inputValue(),
    'Current renamed CRM business')
  await take('retained-during-crm-denial', page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first())
  fixture.setFailure(null); fixture.setCapabilitiesState(null)
}
export const storageAndReceiptJourney = async ({ page, fixture, adminUrl, take }) => {
  await page.goto(adminUrl + '/finance/live/drafts/' + fixtureDraftId + '?tab=document')
  const terms = page.getByRole('textbox', { name: 'Payment terms', exact: true }); await terms.waitFor()
  const before = fixture.attempts.length
  await page.evaluate(() => { window.__draftSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new Error('controlled storage refusal') } })
  await terms.fill('Text held locally while storage refuses')
  await page.getByText(/This browser could not keep the recovery copy/).waitFor()
  const retry = page.getByRole('button', { name: 'Try saving again', exact: true })
  await retry.waitFor()
  await take('local-storage-refusal', page.getByText(/This browser could not keep the recovery copy/))
  assert.equal(fixture.attempts.length, before)
  fixture.loseNextResponse()
  // Keep storage unavailable until the retry itself so a background save cannot consume the simulated failure.
  await retry.evaluate(button => button.addEventListener('click', () => {
    Storage.prototype.setItem = window.__draftSetItem
  }, { capture: true, once: true }))
  await retry.click()
  await page.getByText(/Finance could not complete the request/).waitFor()
  const attempt = fixture.attempts.at(-1)
  await page.reload(); await page.getByRole('textbox', { name: 'Payment terms', exact: true }).waitFor()
  await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  assert.equal(fixture.attempts.filter(item => item.body.key === attempt.body.key).length, 1)
  await take('receipt-recovered-after-reload', page.getByText('Saved to Finance.', { exact: true }))
}
export const newIntentJourney = async ({ page, fixture, adminUrl, take }) => {
  await page.goto(adminUrl + '/finance/live/drafts')
  await page.getByRole('button', { name: 'New invoice draft', exact: true }).click()
  await take('new-draft-before-client', page.getByText('No client selected.', { exact: true }).first())
  await page.getByRole('button', { name: 'Choose who to bill', exact: true }).click()
  await page.getByRole('dialog', { name: 'Choose who to bill', exact: true }).waitFor()
  await page.getByRole('combobox', { name: 'Record type', exact: true }).waitFor()
  await page.getByRole('searchbox', { name: 'Search clients', exact: true }).waitFor()
  await take('bill-to-picker', page.getByRole('button').filter({ hasText: 'one@example.invalid' }))
  assert.match(await page.getByRole('button').filter({ hasText: 'one@example.invalid' }).innerText(), /CRM record ID: record-1/)
  assert.match(await page.getByRole('button').filter({ hasText: 'two@example.invalid' }).innerText(), /CRM record ID: record-2/)
  assert.equal(await page.getByRole('dialog').getByRole('button', { name: 'Next page', exact: true }).count(), 0,
    'A complete one-page client source must not offer or announce a second page')
  await page.getByRole('button').filter({ hasText: 'one@example.invalid' }).click()
  await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  const created = new URL(page.url()).pathname.split('/').at(-1)
  assert.notEqual(created, fixtureDraftId)
  await page.getByRole('button', { name: 'Choose payer', exact: true }).click()
  await page.getByRole('dialog', { name: 'Choose payer', exact: true }).waitFor()
  await page.getByRole('dialog').getByRole('combobox').first().selectOption('person')
  await Promise.all([
    page.waitForResponse(response => response.request().method() === 'PUT'
      && new URL(response.url()).pathname === '/api/finance/drafts/' + created
      && response.request().postDataJSON().content?.payer?.role === 'person'),
    page.getByRole('button').filter({ hasText: 'two@example.invalid' }).click(),
  ])
  await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  assert.equal(fixture.rows.get(created).content.billTo.role, 'business')
  assert.equal(fixture.rows.get(created).content.payer.role, 'person')
  assert.equal(fixture.rows.get(created).content.deliveryContact, null)
  await take('separate-parties', page.getByText('Current Clients record: Casey Morgan', { exact: true }))
  const delivery = page.getByRole('button', { name: 'Choose delivery contact', exact: true })
  await delivery.scrollIntoViewIfNeeded(); await delivery.click()
  await page.getByRole('dialog', { name: 'Choose delivery contact', exact: true }).waitFor()
  const recordType = page.getByRole('combobox', { name: 'Record type', exact: true })
  assert.equal(await recordType.inputValue(), 'person')
  await Promise.all([
    page.waitForResponse(response => response.request().method() === 'PUT'
      && new URL(response.url()).pathname === '/api/finance/drafts/' + created
      && response.request().postDataJSON().content?.deliveryContact?.reference.nativeRecordId === 'record-1'),
    page.getByRole('dialog').getByRole('button').filter({ hasText: 'one@example.invalid' }).click(),
  ])
  await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  assert.equal(fixture.rows.get(created).content.billTo.reference.nativeRecordId, 'record-1')
  assert.equal(fixture.rows.get(created).content.payer.reference.nativeRecordId, 'record-2')
  await delivery.scrollIntoViewIfNeeded()
  await take('delivery-contact-selected', delivery)
  await page.reload(); await page.getByText('Saved to Finance.', { exact: true }).waitFor()
  assert.ok(page.url().includes(created))
}
export const conflictJourney = async ({ page, context, fixture, adminUrl, take }) => {
  const second = await context.newPage()
  try {
    const route = adminUrl + '/finance/live/drafts/' + fixtureDraftId + '?tab=document'
    await page.goto(route); await second.goto(route)
    await page.getByRole('textbox', { name: 'Payment terms', exact: true }).waitFor()
    await second.getByRole('textbox', { name: 'Payment terms', exact: true }).waitFor()
    await Promise.all([
      page.waitForResponse(response => response.request().method() === 'PUT'
        && new URL(response.url()).pathname === '/api/finance/drafts/' + fixtureDraftId
        && response.request().postDataJSON().content?.terms?.value === 'First tab accepted'),
      page.getByRole('textbox', { name: 'Payment terms', exact: true }).fill('First tab accepted'),
    ])
    await page.getByText('Saved to Finance.', { exact: true }).waitFor()
    await second.getByRole('textbox', { name: 'Payment terms', exact: true }).fill('Second tab local words')
    await second.getByText(/This draft changed elsewhere/).waitFor()
    assert.equal(fixture.rows.get(fixtureDraftId).content.terms.value, 'First tab accepted')
    await take('competing-tab-conflict', second.getByText(/This draft changed elsewhere/), second)
    const beforeContinue = fixture.attempts.length
    await second.evaluate(() => { window.__conflictSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = () => { throw new Error('controlled conflict-copy refusal') } })
    await second.getByRole('button', { name: 'Continue from saved version', exact: true }).click()
    await second.getByText(/This browser could not keep the recovery copy/).waitFor()
    await take('competing-tab-storage-refusal', second.getByText(/This browser could not keep the recovery copy/), second)
    assert.equal(fixture.attempts.length, beforeContinue)
    await second.evaluate(() => { Storage.prototype.setItem = window.__conflictSetItem })
    await second.getByRole('button', { name: 'Try saving again', exact: true }).click()
    const currentTerms = second.getByRole('textbox', { name: 'Payment terms', exact: true })
    await second.getByText('Saved to Finance.', { exact: true }).waitFor()
    assert.equal(await currentTerms.inputValue(), 'First tab accepted')
    await second.getByRole('button', { name: 'Your unsaved changes', exact: true }).click()
    const copies = await second.getByRole('textbox', { name: 'Payment terms', exact: true })
      .evaluateAll(nodes => nodes.map(node => ({ value: node.value, disabled: node.disabled })))
    assert.ok(copies.some(field => field.value === 'Second tab local words' && field.disabled))
    assert.ok(copies.some(field => field.value === 'First tab accepted' && !field.disabled))
    assert.equal(fixture.attempts.length, beforeContinue)
    await take('competing-tab-continued-with-previous-copy',
      second.getByRole('button', { name: 'Your unsaved changes', exact: true }), second)
    fixture.tombstone(fixtureDraftId)
    await page.getByRole('textbox', { name: 'Payment terms', exact: true }).fill('Cannot revive this document')
    await page.getByText(/This draft was deleted/).waitFor()
    await take('permanent-tombstone', page.getByText(/This draft was deleted/))
  } finally { await second.close() }
}

export const deleteDraftJourney = async ({ page, fixture, adminUrl, take }) => {
  await page.goto(adminUrl + '/finance/live/drafts')
  await page.getByRole('button', { name: 'Resume draft', exact: true }).first().click()
  await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first().waitFor()
  const id = new URL(page.url()).pathname.split('/').at(-1)
  const openDelete = async () => {
    const actions = page.getByRole('button', { name: 'Actions', exact: true })
    if (await actions.isVisible()) await actions.click()
    else {
      await page.getByRole('button', { name: 'More page actions', exact: true }).click()
      const nested = page.getByRole('menuitem', { name: 'Actions', exact: true })
      if (await nested.isVisible()) await nested.click()
    }
    await page.getByRole('menuitem', { name: 'Delete draft', exact: true }).click()
    await page.getByRole('dialog', { name: 'Delete this invoice draft?', exact: true }).waitFor()
  }
  const before = fixture.attempts.filter(attempt => attempt.method === 'DELETE').length
  await openDelete()
  await take('delete-confirmation', page.getByRole('dialog', { name: 'Delete this invoice draft?', exact: true }))
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  assert.equal(fixture.attempts.filter(attempt => attempt.method === 'DELETE').length, before)
  await openDelete()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete draft', exact: true }).click()
  await page.getByText(/This draft was deleted/).waitFor()
  assert.equal(fixture.attempts.filter(attempt => attempt.method === 'DELETE').length, before + 1)
  assert.ok(fixture.rows.get(id).deletedAt)
  await page.reload()
  await take('deleted-through-header-after-reload', page.getByText(/This draft was deleted/))
}
