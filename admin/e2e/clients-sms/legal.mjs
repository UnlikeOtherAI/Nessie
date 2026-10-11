import assert from 'node:assert/strict'
import { join } from 'node:path'

/** Provider-shaped metadata drives controls; the mock keeps synthetic filenames only. */
export const verifyLegalDocuments = async ({ page, origin, artifacts, control }) => {
  await control({ reset: true, scenario: 'legal' })
  const applicationPath = '/admin/phone-numbers/applications/b4360372-a950-4de6-8d08-f0e2763777d6?step=requirements'
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + applicationPath)
    await page.getByRole('button', { name: 'Add a new Business-register excerpt', exact: true }).click()
    const evidence = page.getByRole('group', { name: 'Business-register excerpt', exact: true })
    assert.equal(await evidence.getByRole('button', { name: 'Add document', exact: true }).isDisabled(), width === 390,
      'The address selection survives the desktop remount')
    await evidence.getByRole('button', { name: 'Add a business address', exact: true }).click()
    await page.getByRole('button', { name: 'Save address', exact: true }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(artifacts, 'address-creation-' + width + '.png'), fullPage: true })
    if (width === 390) {
      await page.getByLabel('Region / state', { exact: true }).fill('London')
      await page.getByRole('button', { name: 'Save address', exact: true }).click()
      await page.getByRole('option', { name: /10 Example Street, London/ }).waitFor({ state: 'attached' })
      assert.ok(await page.getByLabel('Business address', { exact: true }).inputValue())
    } else {
      await evidence.getByRole('button', { name: 'Cancel address', exact: true }).click()
      const addressId = await page.getByLabel('Business address', { exact: true }).locator('option').nth(1).getAttribute('value')
      await page.getByLabel('Business address', { exact: true }).selectOption(addressId)
    }
    assert.equal(await evidence.getByRole('button', { name: 'Add document', exact: true }).isDisabled(), false)
    await page.getByRole('button', { name: 'Add a new Representative’s identity', exact: true }).click()
    const identity = page.getByRole('group', { name: 'Representative’s identity', exact: true })
    assert.equal(await identity.getByRole('button', { name: 'Add document', exact: true }).isDisabled(), width === 390,
      'The identity attributes survive the desktop remount')
    if (width === 1280) assert.equal(await page.getByLabel('Identity document number', { exact: true }).inputValue(), 'SAMPLE-123')
    await page.getByLabel('Identity document number', { exact: true }).fill('SAMPLE-123')
    assert.equal(await identity.getByRole('button', { name: 'Add document', exact: true }).isDisabled(), false)
    await page.getByLabel('Business address', { exact: true }).scrollIntoViewIfNeeded()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(artifacts, 'document-attributes-' + width + '.png'), fullPage: true })
  }
  const identity = page.getByRole('group', { name: 'Representative’s identity', exact: true })
  const file = page.getByLabel('Upload Representative’s identity', { exact: true })
  await file.setInputFiles({ name: 'too-large.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(5_000_001) })
  await page.getByText('Choose a PDF, JPEG or PNG under 5 MB.', { exact: false }).waitFor()
  assert.equal(await identity.getByRole('button', { name: 'Add document', exact: true }).isDisabled(), true)
  const { calls } = await control({})
  assert.equal(calls.filter((call) => call.path.endsWith('/documents')).length, 0, 'Oversized evidence never uploaded')
  await file.setInputFiles([])
  const added = page.waitForResponse((response) => response.url().endsWith('/documents') && response.status() === 200)
  await identity.getByRole('button', { name: 'Add document', exact: true }).click()
  const id = (await (await added).json()).data.id
  await page.waitForFunction((documentId) => document.querySelector('select[aria-label="Representative’s identity"]')?.value === documentId, id)
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  const directory = (await (await page.request.get(origin + '/api/sms/directory')).json()).data
  const document = directory.businesses.flatMap((business) => business.documents).find((row) => row.id === id)
  assert.equal(document.hasFile, false, 'Metadata-only evidence does not fabricate an uploaded file')
  assert.ok(directory.applications.find((row) => row.id === 'b4360372-a950-4de6-8d08-f0e2763777d6').documentIds.includes(id),
    'The selected document is saved before the isolated server fixture is reset')
  await control({ reset: true })
  await page.setViewportSize({ width: 390, height: 844 })
}
