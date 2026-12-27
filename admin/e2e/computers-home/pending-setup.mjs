import assert from 'node:assert/strict'

/** Hold the actual dialog's callbacks at the point a user could change course. */
export async function checkPendingSetup(page, adminUrl) {
  const start = (query) => page.goto(`${adminUrl}/e2e/computers-home/index.html?state=first&add=1&${query}`)
  const resume = () => page.evaluate(() => window.dispatchEvent(new Event('resume-computer-setup')))
  const dialog = page.getByRole('dialog')
  const button = (name) => dialog.getByRole('button', { exact: true, name })

  await start('desktop=1&connect=online&hold=desktop')
  await button('Connect this computer').click()
  await button('Connecting…').waitFor()
  for (const name of ['Cancel', 'Not yet — show me how', 'Yes, it is installed']) {
    assert.ok(await button(name).isDisabled(), `${name} waits for the connection`)
  }
  await resume()
  await dialog.getByText('Computer connected', { exact: true }).waitFor()

  await start('link=1&hold=lookup')
  await button('Checking…').waitFor()
  assert.equal(await dialog.getByRole('textbox', { disabled: true }).count(), 8, 'lock every submitted digit')
  await resume()
  await dialog.getByText('Studio Mac', { exact: true }).waitFor()

  await start('step=share&connect=online&hold=share')
  const everyone = dialog.getByRole('switch', { name: 'Everyone in Product can use it' })
  await everyone.click()
  await button('Save and choose agents').click()
  await button('Saving…').waitFor()
  assert.ok(await button('Close').isDisabled())
  await page.keyboard.press('Escape')
  assert.ok(await dialog.isVisible())
  await resume()
  await dialog.getByText('Sharing could not be saved.', { exact: false }).waitFor()
  assert.ok(await button('Close').isEnabled())
  assert.ok(await everyone.isChecked(), 'the sharing choice survives a refusal')
  await button('Save and choose agents').click()
  await dialog.waitFor({ state: 'detached' })
}
