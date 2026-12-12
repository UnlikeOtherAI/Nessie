import assert from 'node:assert/strict'
import { join } from 'node:path'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { purchaseNumbers } from './purchase-steps.mjs'

const applicationId = 'b4360372-a950-4de6-8d08-f0e2763777d6'
const applicationPath = '/admin/phone-numbers/applications/' + applicationId + '?step=requirements'
const directory = async (page, origin) => (await (await page.request.get(origin + '/api/v1/comms/sms-administration/directory')).json()).data
const barrier = () => {
  let release
  const promise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('SMS race barrier timed out')), 30_000)
    timer.unref()
    release = () => { clearTimeout(timer); resolve() }
  })
  return { promise, release }
}

/** Deliberately overlap requests; all evidence and payment responses are synthetic. */
export const verifyDraftHardening = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) {
    await control({ reset: true })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + applicationPath)
    await page.getByLabel(/^Legal business name/).fill('Earlier edit')
    const dispatched = barrier(), release = barrier(), completed = barrier()
    await page.route('**/api/v1/comms/sms-administration/applications/' + applicationId + '/draft', async (route) => {
      const response = await route.fetch()
      dispatched.release()
      await release.promise
      await route.fulfill({ response })
      completed.release()
    }, { times: 1 })
    await dispatched.promise
    // SPA navigation unmounts the form without killing its outstanding request.
    await page.getByRole('button', { name: 'Applications', exact: true }).first().click()
    await page.getByRole('button', { name: 'Add number', exact: true }).waitFor()
    await page.getByLabel(/^Legal business name/).waitFor({ state: 'detached' })
    await page.getByRole('row').filter({ hasText: 'Czechia' }).filter({ hasText: 'UnlikeOtherAI Ltd' })
      .getByRole('button', { name: 'Application', exact: true }).click()
    await page.waitForURL((url) => url.pathname.endsWith(applicationId))
    await waitForStackSettled(page)
    await page.getByLabel(/^Legal business name/).fill('Newer recovered edit')
    const localName = () => page.evaluate((id) => Object.entries(localStorage)
      .filter(([key]) => key.endsWith(':sms-application:' + id))
      .map(([, value]) => JSON.parse(value).fields.business_name), applicationId)
    assert.deepEqual(await localName(), ['Newer recovered edit'], 'New edits are persisted before the old save resolves')
    // Keep the new save unavailable so the reload proves local recovery, not a server echo.
    await page.route('**/api/v1/comms/sms-administration/applications/' + applicationId + '/draft', (route) => route.abort())
    release.release()
    await completed.promise
    await page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor()
    assert.deepEqual(await localName(), ['Newer recovered edit'], 'The old save cannot replace the reopened draft')
    await page.reload()
    await page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor()
    assert.equal(await page.getByLabel(/^Legal business name/).inputValue(), 'Newer recovered edit')
    await page.unroute('**/api/v1/comms/sms-administration/applications/' + applicationId + '/draft')
    await page.getByRole('button', { name: 'Retry saving', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Retry saving', exact: true }).click()
    await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
    assert.equal((await directory(page, origin)).applications.find((row) => row.id === applicationId)
      .fields.business_name, 'Newer recovered edit')
    await page.screenshot({ path: join(artifacts, 'draft-reopen-race-' + width + '.png'), fullPage: true })

    await control({ reset: true })
    await page.goto(origin + applicationPath)
    const first = page.getByRole('group', { name: 'Business registration document', exact: true })
    const second = page.getByRole('group', { name: 'Government-issued ID or Passport', exact: true })
    await first.getByRole('button', { name: 'Replace', exact: true }).click()
    await second.getByRole('button', { name: 'Replace', exact: true }).click()
    const uploadStarted = barrier(), finishUpload = barrier()
    const uploads = []
    const bothUploaded = barrier()
    await page.route('**/api/v1/comms/sms-administration/applications/' + applicationId + '/documents', async (route) => {
      if (!uploads.length) { uploadStarted.release(); await finishUpload.promise }
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      uploads.push((await response.json()).data.id)
      await route.fulfill({ response })
      if (uploads.length === 2) bothUploaded.release()
    })
    await first.getByRole('button', { name: 'Save', exact: true }).click()
    await uploadStarted.promise
    await second.getByRole('button', { name: 'Save', exact: true }).click()
    finishUpload.release()
    await bothUploaded.promise
    await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
    const saved = (await directory(page, origin)).applications.find((row) => row.id === applicationId)
    assert.equal(uploads.length, 2)
    for (const id of uploads) assert.ok(saved.documentIds.includes(id), 'Both queued document selections survive')
    await page.reload()
    // Each requirement shows the document it now uses, by name, as one row.
    await first.getByText('Business registration', { exact: true }).waitFor()
    await second.getByText('Government-issued ID', { exact: true }).waitFor()
    await page.unroute('**/api/v1/comms/sms-administration/applications/' + applicationId + '/documents')
    await page.screenshot({ path: join(artifacts, 'queued-evidence-' + width + '.png'), fullPage: true })

    await control({ reset: true, scenario: 'payment' })
    const purchasePath = '/admin/phone-numbers/new?country=GB'
      + '&application=9e90726b-163e-4bd9-869f-c986ae966e5e&step=chooseNumber'
    await page.goto(origin + purchasePath)
    const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
    await purchaseNumbers(dialog, { names: { '+44 7700 900789': 'Recoverable request' } })
    await dialog.getByRole('button', { name: 'Pay', exact: true }).waitFor()
    const operationId = new URL(page.url()).searchParams.get('operation')
    const savedUrl = page.url()
    for (const [acquisitionState, paymentState] of [
      ['uncertain', 'paid'], ['acquisition_billing_pending', 'refund_required'], ['failed', 'refund_required'],
    ]) {
      await control({ operationId, acquisitionState, paymentState })
      await page.reload()
      // The row refreshes by itself and offers the number's own page, where its setup continues.
      await dialog.getByRole('button', { name: 'Number details', exact: true }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: 'Check status', exact: true }).count(), 0)
      assert.equal(await dialog.getByRole('button', { name: 'Choose number', exact: true }).count(), 0)
      assert.equal(await dialog.getByRole('checkbox').count(), 0)
    }
    await control({ operationId, acquisitionState: 'failed', paymentState: 'ended' })
    await page.reload()
    await dialog.getByRole('button', { name: 'Choose number', exact: true }).click()
    await dialog.getByRole('checkbox').first().waitFor({ state: 'attached' })
    // Also recover when the URL loses the operation parameter entirely.
    await page.goto(origin + purchasePath)
    await dialog.getByRole('checkbox').first().waitFor({ state: 'attached' })
    await page.goto(savedUrl)
    await dialog.getByRole('button', { name: 'Choose number', exact: true }).waitFor()
    await page.screenshot({ path: join(artifacts, 'failed-acquisition-' + width + '.png'), fullPage: true })
  }
}
