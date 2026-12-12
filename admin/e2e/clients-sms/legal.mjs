import assert from 'node:assert/strict'
import { join } from 'node:path'

const ukAddress = 'b1f0c2d3-1111-4aaa-8bbb-000000000001'
const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'

/** Provider-shaped metadata drives controls; the mock keeps synthetic filenames only. */
export const verifyLegalDocuments = async ({ page, origin, artifacts, control }) => {
  await control({ reset: true, scenario: 'legal' })
  const applicationPath = '/admin/phone-numbers/applications/b4360372-a950-4de6-8d08-f0e2763777d6?step=requirements'
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + applicationPath)
    // The saved registration document is used as it is; Replace opens the form with its address attribute.
    const evidence = page.getByRole('group', { name: 'Business registration document', exact: true })
    await evidence.getByRole('button', { name: 'Replace', exact: true }).click()
    // The business's only ready address is chosen without asking.
    const addressSelect = evidence.getByRole('combobox', { name: 'Business address', exact: true })
    if (width === 390) assert.equal(await addressSelect.inputValue(), ukAddress)
    assert.equal(await evidence.getByRole('button', { name: 'Save', exact: true }).isDisabled(), false)
    await evidence.getByRole('button', { name: 'Add a business address', exact: true }).click()
    const city = evidence.getByLabel(/^City\s*\*?$/)
    const saveAddress = evidence.getByRole('button', { name: 'Save address', exact: true })
    await city.fill('')
    assert.equal(await saveAddress.isDisabled(), !expectInlineValidation,
      `${width}px: empty address save button did not match the expected validation state`)
    if (expectInlineValidation) {
      await saveAddress.click()
      assert.equal(await city.getAttribute('aria-invalid'), 'true', `${width}px: empty city had no inline error`)
      assert.equal(await evidence.getByRole('alert').getByText('Required', { exact: true }).count(), 2,
        `${width}px: both empty address fields have inline errors`)
    }
    await saveAddress.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(artifacts, 'address-creation-empty-city-' + width + '.png'), fullPage: true })
    await city.fill('London')
    await saveAddress.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(artifacts, 'address-creation-' + width + '.png'), fullPage: true })
    if (width === 390) {
      await page.getByLabel(/^Region \/ state/).fill('London')
      await saveAddress.click()
      await addressSelect.locator('option').nth(2).waitFor({ state: 'attached' })
      assert.notEqual(await addressSelect.inputValue(), ukAddress, 'The new address becomes the choice')
    } else {
      await evidence.getByRole('button', { name: 'Cancel address', exact: true }).click()
      await addressSelect.selectOption(ukAddress)
    }
    assert.equal(await evidence.getByRole('button', { name: 'Save', exact: true }).isDisabled(), false)
    const identity = page.getByRole('group', { name: 'Government-issued ID or Passport', exact: true })
    await identity.getByRole('button', { name: 'Replace', exact: true }).click()
    // A key Nessie has no name for is labelled from the machine key.
    const number = page.getByLabel('Document number', { exact: true })
    if (width === 1280) assert.equal(await number.inputValue(), 'SAMPLE-123', 'Attributes survive the desktop remount')
    await number.fill('SAMPLE-123')
    assert.equal(await identity.getByRole('button', { name: 'Save', exact: true }).isDisabled(), false)
    await addressSelect.scrollIntoViewIfNeeded()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(artifacts, 'document-attributes-' + width + '.png'), fullPage: true })
  }
  const identity = page.getByRole('group', { name: 'Government-issued ID or Passport', exact: true })
  const file = page.getByLabel('Upload Government-issued ID or Passport', { exact: true })
  await file.setInputFiles({ name: 'too-large.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(5_000_001) })
  await page.getByText('Choose a PDF, JPEG or PNG under 5 MB.', { exact: false }).waitFor()
  assert.equal(await identity.getByRole('button', { name: 'Upload', exact: true }).isDisabled(), true)
  const { calls } = await control({})
  assert.equal(calls.filter((call) => call.path.endsWith('/documents')).length, 0, 'Oversized evidence never uploaded')
  await file.setInputFiles([])
  const added = page.waitForResponse((response) => response.url().endsWith('/documents') && response.status() === 200)
  await identity.getByRole('button', { name: 'Save', exact: true }).click()
  const id = (await (await added).json()).data.id
  await identity.getByText('Government-issued ID', { exact: true }).waitFor()
  await page.getByText('Draft saved automatically.', { exact: true }).waitFor()
  const directory = (await (await page.request.get(origin + '/api/v1/comms/sms-administration/directory')).json()).data
  const document = directory.businesses.flatMap((business) => business.documents).find((row) => row.id === id)
  assert.equal(document.hasFile, false, 'Metadata-only evidence does not fabricate an uploaded file')
  assert.ok(directory.applications.find((row) => row.id === 'b4360372-a950-4de6-8d08-f0e2763777d6').documentIds.includes(id),
    'The selected document is saved before the isolated server fixture is reset')
  await control({ reset: true })
  await page.setViewportSize({ width: 390, height: 844 })
}
