import assert from 'node:assert/strict'

/** Ordinary browser forms call the real API; only the fixture provider transport is simulated. */
export const verifyActualLegalApplication = async ({ page, origin, width, shot }) => {
  await page.goto(origin + '/admin/phone-numbers')
  await page.getByRole('button', { name: 'Add number', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add number', exact: true })
  await dialog.getByLabel('Number country', { exact: true }).selectOption('GB')
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog.getByRole('button', { name: 'Use a different business', exact: true }).click()
  await dialog.getByLabel('Legal business', { exact: true }).selectOption('new')
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await dialog.getByLabel(/^Business name/).fill('Browser legal fixture ' + width)
  const applicationId = new URL(page.url()).searchParams.get('application')
  assert.ok(applicationId)
  await dialog.getByRole('button', { name: 'Add a business address', exact: true }).click()
  const address = dialog.getByRole('group', { name: 'Add a business address', exact: true })
  for (const [label, value] of [
    ['Business name', 'Browser legal fixture ' + width], ['Street address', '1 Synthetic Road'],
    ['City', 'London'], ['Region / state', 'London'], ['Postcode', 'SW1A 1AA'], ['Country code (two letters)', 'GB'],
  ]) await address.getByLabel(label, { exact: true }).fill(value)
  await address.getByRole('button', { name: 'Save address', exact: true }).click()
  await address.waitFor({ state: 'hidden' })
  assert.ok(await dialog.getByLabel('Legal address', { exact: true }).inputValue())
  // Synthetic bytes exercise FileService storage; no personal document or live provider is involved.
  await dialog.getByLabel('Upload Business address', { exact: true }).setInputFiles({
    name: 'synthetic-address.pdf', mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% Synthetic SMS browser fixture, not a legal document\n%%EOF'),
  })
  const documentSaved = page.waitForResponse((response) => response.url().endsWith('/documents') && response.status() === 200)
  await dialog.getByRole('button', { name: 'Add document', exact: true }).click()
  await documentSaved
  await dialog.getByRole('option', { name: /synthetic-address.pdf/ }).waitFor({ state: 'attached' })
  await page.waitForFunction(() => Boolean(document.querySelector('select[aria-label="Business address"]')?.value))
  const invalid = await dialog.locator('form').evaluate((form) => Array.from(form.elements)
    .filter((field) => field.willValidate && !field.validity.valid).map((field) => field.getAttribute('aria-label') || field.id))
  assert.deepEqual(invalid, [], 'The completed legal form must pass native validation')
  const continued = page.waitForResponse((response) => response.url().endsWith('/save'))
  await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  const continuedResponse = await continued
  assert.equal(continuedResponse.status(), 200, (await continuedResponse.json()).error?.code ?? 'Application save rejected')
  await dialog.getByLabel('Application contact email', { exact: false }).fill('applications@example.test')
  const draftSaved = page.waitForResponse((response) => response.url().endsWith('/draft') && response.status() === 200)
  await dialog.getByRole('button', { name: 'Save draft', exact: true }).click()
  await draftSaved
  await page.reload()
  assert.equal(await dialog.getByLabel('Application contact email', { exact: false }).inputValue(), 'applications@example.test')
  await dialog.getByText(/1 Synthetic Road, London, London, SW1A 1AA/).waitFor()
  await shot(page, 'production-application-review-' + width)
  await dialog.getByRole('button', { name: 'Submit application', exact: true }).click()
  await dialog.getByRole('heading', { name: 'Application submitted', exact: true }).waitFor()
  await page.reload()
  await dialog.getByRole('heading', { name: 'Application submitted', exact: true }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: 'Submit application', exact: true }).count(), 0)
  await shot(page, 'production-application-submitted-' + width)
  await dialog.getByRole('button', { name: 'Back', exact: true }).click()
  await dialog.getByRole('heading', { name: 'Submitted details', exact: true }).waitFor()
  assert.equal(await dialog.getByRole('button', { name: 'Submit application', exact: true }).count(), 0)
  assert.equal(await dialog.getByRole('textbox').count(), 0, 'Submitted details stay read-only after Back')
  return applicationId
}

/**
 * The fixture has no UOA SMS machine authority, so the agent's prepaid consent cannot be recorded: the
 * save is refused before anything is written and says why. The accepted path is the mock journey's J09.
 */
export const verifyActualAgentAssignment = async ({ page, origin, metadata, shot }) => {
  await page.goto(origin + '/admin/teams/' + metadata.teamId + '/phone-numbers/' + metadata.numberId)
  await page.getByRole('heading', { name: 'Responsible agent', exact: true }).waitFor()
  const picker = page.getByPlaceholder('Choose an agent')
  await picker.fill('Customer assistant')
  await page.getByRole('button', { name: /Customer assistant/ }).click()
  const refused = page.waitForResponse((response) => response.url().endsWith('/numbers/' + metadata.numberId)
    && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Save assignment', exact: true }).click()
  const response = await refused
  assert.equal(response.status(), 503)
  assert.equal((await response.json()).error.code, 'PREPAID_UNAVAILABLE')
  await page.getByText('Prepaid texts aren’t set up on this Nessie server yet', { exact: false }).waitFor()
  await shot(page, 'production-agent-prepaid-unavailable')
  await page.reload()
  await page.getByRole('heading', { name: 'Responsible agent', exact: true }).waitFor()
  assert.equal(await page.getByText('Customer assistant', { exact: true }).count(), 0)
}
