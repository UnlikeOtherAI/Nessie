import assert from 'node:assert/strict'
import { join } from 'node:path'

/** Provider-shaped metadata drives controls; the mock keeps synthetic filenames only. */
export const verifyLegalDocuments = async ({ page, origin, artifacts, control }) => {
  await control({ reset: true, scenario: 'legal' })
  await page.goto(origin + '/admin/phone-numbers/applications/b4360372-a950-4de6-8d08-f0e2763777d6?step=requirements')
  const upload = page.getByLabel('Upload Business-register excerpt', { exact: true })
  assert.equal(await upload.isDisabled(), true)
  await page.getByRole('button', { name: 'Add a business address', exact: true }).click()
  await page.getByRole('button', { name: 'Save address', exact: true }).click()
  await page.getByRole('option', { name: /10 Example Street, London/ }).waitFor({ state: 'attached' })
  assert.ok(await page.getByLabel('Evidence address', { exact: true }).inputValue())
  assert.equal(await upload.isDisabled(), false)
  const identity = page.getByLabel('Upload Representative’s identity', { exact: true })
  assert.equal(await identity.isDisabled(), true)
  await page.getByLabel('Identity document number', { exact: true }).fill('SAMPLE-123')
  assert.equal(await identity.isDisabled(), false)
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.getByLabel('Evidence address', { exact: true }).scrollIntoViewIfNeeded()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(artifacts, 'document-attributes-' + width + '.png'), fullPage: true })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByLabel('Identity document number', { exact: true }).fill('SAMPLE-123')
  await identity.setInputFiles({ name: 'too-large.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(5_000_001) })
  await page.getByText('Choose a PDF, JPEG or PNG under 5 MB.', { exact: false }).waitFor()
  const { calls } = await control({})
  assert.equal(calls.filter((call) => call.path.endsWith('/documents')).length, 0, 'Oversized evidence never uploaded')
  await control({ reset: true })
}
