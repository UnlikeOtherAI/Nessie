import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const verifyFieldWrites = async (page, state) => {
  const field = page.getByRole('textbox', { name: 'New field name' })
  const add = page.getByRole('button', { name: 'Add field', exact: true })
  const root = '/api/v1/comms/email-signature/fields'
  const creates = () => state.writes.filter(write => write.path === root)
  for (const [label, key] of [['Phone', 'PHONE'], ['Phône', 'PHONE'], ['Full name', 'FULL_NAME'], ['Email', 'EMAIL']]) {
    await field.fill(label)
    await page.getByText(`A field with the code {${key}} already exists.`).waitFor()
    assert.ok(await add.isDisabled())
    await field.press('Enter')
    assert.equal(await field.inputValue(), label)
  }
  await field.fill('Office')
  await field.press('Enter')
  const rename = page.getByRole('textbox', { name: 'Rename the field Office', exact: true })
  await rename.and(page.locator(':enabled')).waitFor()
  assert.deepEqual(creates().map(write => write.body), [{ label: 'Office' }])

  const path = root + '/' + state.fields.find(row => row.key === 'OFFICE').id
  const refusal = Promise.withResolvers()
  await page.route('**' + path, async route => {
    await refusal.promise
    await route.fulfill({ status: 500, json: { error: { code: 'UNAVAILABLE', message: 'fixture unavailable' } } })
  }, { times: 1 })
  const request = page.waitForRequest(req => req.url().endsWith(path) && req.method() === 'PATCH')
  await rename.fill('Branch')
  await rename.press('Enter')
  try {
    assert.deepEqual((await request).postDataJSON(), { label: 'Branch' })
    await rename.and(page.locator(':disabled')).waitFor()
    assert.ok(await field.isDisabled())
  } finally { refusal.resolve() }
  const error = page.getByText("That change couldn't be saved. Try again.", { exact: true })
  await error.waitFor()
  assert.equal(await rename.inputValue(), 'Branch')
  await rename.press('Enter')
  await page.getByRole('textbox', { name: 'Rename the field Branch', exact: true }).and(page.locator(':enabled')).waitFor()
  await error.waitFor({ state: 'detached' })
  assert.equal(state.fields.find(row => row.key === 'OFFICE').label, 'Branch')
  assert.equal(state.writes.filter(write => write.path === path && write.method === 'PATCH').length, 1)
}

export const verifySignatureFields = async (panel, width, screenshot) => {
  // The company template: editor, raw mode, insert field, fields manager, preview.
  const { page, state } = panel
  await page.goto(`${ADMIN_URL}/signature-tab`)
  await page.getByRole('button', { name: 'Save signature' }).waitFor()
  await page.frameLocator('iframe[title="How it will look"]').getByText('Jana Nováková').waitFor()
  await screenshot(page, `template-${width}`)
  // Raw mode shows the Markdown source; inserting a field drops a {KEY} token.
  await page.getByRole('radio', { name: 'Raw text', exact: true }).click()
  const raw = page.getByRole('textbox', { name: 'Company signature template' })
  assert.ok((await raw.inputValue()).includes('{FULL_NAME}'))
  await page.getByRole('button', { name: 'Insert field', exact: true }).click()
  await page.getByRole('menuitem', { name: /Phone/ }).click()
  assert.ok((await raw.inputValue()).includes('{PHONE}'))
  await screenshot(page, `template-raw-${width}`)
  // Save sends the edited Markdown.
  await page.getByRole('button', { name: 'Save signature' }).click()
  await page.getByRole('button', { name: 'Save signature' }).and(page.locator(':disabled')).waitFor()
  assert.equal(state.writes.at(-1).path, '/api/v1/comms/email-signature/template')
  const authored = state.template
  await page.getByRole('button', { name: 'Change design' }).click()
  await screenshot(page, `template-change-design-${width}`)
  await page.getByRole('button', { name: 'Compact', exact: true }).click()
  assert.equal(await raw.inputValue(), authored, 'changing the design preserves existing words')
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await verifyFieldWrites(page, state)
  // A new field's key is previewed as it is typed, then created.
  await page.getByRole('textbox', { name: 'New field name' }).fill('Mobile phone')
  await page.getByText('The template will use {MOBILE_PHONE}.').waitFor()
  await screenshot(page, `field-key-preview-${width}`)
  await page.getByRole('button', { name: 'Add field', exact: true }).click()
  await page.getByText('{MOBILE_PHONE}', { exact: true }).waitFor()
  // Removing a field asks first and says what is lost.
  await page.getByRole('button', { name: 'Remove the field Mobile phone' }).click()
  await page.getByText(/everyone's answers to it are deleted/).waitFor()
  await screenshot(page, `field-remove-confirm-${width}`)
  await page.getByRole('button', { name: 'Remove field', exact: true }).click()
  await page.getByText('{MOBILE_PHONE}', { exact: true }).waitFor({ state: 'detached' })
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.unexpected, [])
  await panel.context.close()
}
