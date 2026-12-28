import assert from 'node:assert/strict'
import { fixtureContext, sourceFixtures } from './fixture.mjs'

/** Intercepted billing reads and mobile bridge responses only. No hosted navigation. */
export const checkReceiptRecovery = async (browser, origin, width = 390) => {
  const { context, page, state } = await fixtureContext(browser, {
    native: true, nativeOutcome: ['opened', 'failed'], width,
  })
  try {
    state.purchaseStatusSequence = ['open', 'requires_action', 'succeeded']
    state.purchaseStatusContinuations = true
    await page.goto(`${origin}/admin/billing`)
    await page.getByRole('button', { name: 'Koupit kredity', exact: true }).click()
    const offers = sourceFixtures.cs['credits-manager'].funding_policy.offers
    const offer = offers.find(item => item.available && item.action.enabled)
    await page.getByRole('dialog').getByRole('button', { name: offer.action.label, exact: true }).click()
    await page.waitForFunction(() => window.__billingOpened.length === 1)
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('nessie:native-app-foreground', { detail: true })))

    const notice = page.getByTestId('uoa-billing-checkout-return')
    const check = notice.getByRole('button', { name: 'Zkontrolovat znovu' })
    const resume = notice.getByRole('button', { name: 'Pokračovat v platbě' })
    const title = key => notice.getByText(sourceFixtures.cs['purchase-status'].states[key].title, { exact: true })
    await title('open').waitFor()
    await resume.waitFor()
    state.purchaseStatusFailure = true
    await check.click()
    await notice.getByText('Stav platby teď nemůžeme ověřit.', { exact: true }).waitFor()
    assert.equal(await title('open').count(), 0)
    assert.equal(await resume.count(), 0)

    state.purchaseStatusFailure = false
    await check.click()
    await title('requires_action').waitFor()
    await resume.click()
    const openerError = notice.getByText('Otevření platby se nepodařilo. Zkuste to znovu.', { exact: true })
    await openerError.waitFor()
    state.creditsFailure = true
    await check.click()
    await title('succeeded').waitFor()
    await notice.getByText('Stav platby je ověřený, ale fakturační údaje se nepodařilo obnovit.').waitFor()
    assert.equal(await openerError.count(), 0)
    assert.equal(await resume.count(), 0)
    assert.equal(state.purchases, 1)
    assert.deepEqual(state.purchaseStatusReads.map(read => read.purchaseId), Array(4).fill('synthetic-purchase-123'))
    assert.equal(await page.evaluate(() => window.__billingOpened.length), 2)
  } finally {
    await context.close()
  }
}
