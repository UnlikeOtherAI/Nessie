import assert from 'node:assert/strict'

/** Only the in-memory client gets these synthetic preview bytes. */
export const checkThemeReview = async page => {
  const dialog = page.getByRole('dialog')
  const choose = dialog.getByLabel('ZIP file', { exact: true })
  const scope = dialog.getByRole('combobox', { name: 'Available to', exact: true })
  const makeDefault = dialog.getByRole('switch', { name: 'Make default', exact: true })
  const submit = dialog.getByRole('button', { name: 'Upload', exact: true })
  const reopen = page.getByRole('button', { name: 'Open theme review', exact: true })
  const access = state => page.evaluate(detail => window.dispatchEvent(new CustomEvent('theme-access', { detail })), state)
  const requests = () => page.evaluate(() => window.formValidationFixture.calls
    .filter(call => call.path.startsWith('/api/v1/identity/themes')))
  const path = '/api/v1/identity/themes'
  const buffer = Buffer.from('Synthetic theme')
  const archive = buffer.toString('base64')
  const preview = { path: path + '/preview', body: { archive } }
  const select = async () => {
    await choose.setInputFiles({ name: 'example.zip', mimeType: 'application/zip', buffer })
    await dialog.getByText('Example', { exact: true }).waitFor()
  }

  await select()
  await scope.selectOption('organization')
  await makeDefault.click()
  await access('team')
  await reopen.waitFor()
  assert.deepEqual(await requests(), [preview])

  await reopen.click()
  assert.equal(await submit.isDisabled(), true)
  assert.equal(await makeDefault.getAttribute('aria-checked'), 'false')
  await select()
  await makeDefault.click()
  await access('both')
  assert.equal(await scope.inputValue(), 'team')
  await access('team')
  await scope.waitFor({ state: 'detached' })
  await submit.click()
  await reopen.waitFor()
  const upload = { path, body: { archive, scope: 'team', makeDefault: true } }
  assert.deepEqual(await requests(), [preview, preview, upload])

  await reopen.click()
  await select()
  await access('none')
  await page.getByText('Read only', { exact: true }).waitFor()
  await access('both')
  await reopen.waitFor()
  assert.deepEqual(await requests(), [preview, preview, upload, preview])
}
