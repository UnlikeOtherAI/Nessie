import assert from 'node:assert/strict'
import { createOnboardingFixtures } from './fixtures.mjs'

/** Exercise both real entry points; intercept consent before any real account is touched. */
export const checkGoogleOnboarding = async ({ adminUrl, check, newPage, shot }) => {
  for (const width of [1280, 390]) {
    for (const scope of ['user', 'team']) {
      for (const address of ['', 'person@gmail.com', 'person@workspace.example']) {
        await check(`Google ${scope}, ${width}px, ${address || 'no address'}`, async () => {
          const fixture = createOnboardingFixtures({ google: true })
          const { close, page } = await newPage(fixture)
          try {
            await page.setViewportSize({ width, height: 900 })
            await page.route('https://accounts.google.com/**', (route) => route.fulfill({
              contentType: 'text/html', body: '<h1>Google consent destination</h1>',
            }))
            await page.goto(`${adminUrl}${scope === 'team' ? '/admin/email-addresses' : '/settings/accounts'}`,
              { timeout: 120_000 })
            const add = page.getByRole('button', { name: scope === 'team' ? 'Add address' : 'Connect email', exact: true })
            await add.waitFor({ timeout: 120_000 })
            const hideHelp = page.getByRole('button', { name: 'Hide help', exact: true })
            if (await hideHelp.isVisible()) await hideHelp.click()
            await add.click()
            const dialog = page.getByRole('dialog', { name: 'Connect email' })
            if (address) {
              await dialog.getByPlaceholder('name@company.com').fill(address)
              await dialog.getByRole('button', { name: 'Continue', exact: true }).click()
            } else {
              await shot(page, `google-${scope}-${width}-before-launch`)
              await dialog.getByRole('button', { name: 'Google', exact: true }).click()
            }
            await page.waitForURL('https://accounts.google.com/**')
            await page.getByRole('heading', { name: 'Google consent destination' }).waitFor()
            assert.equal(fixture.oauthAttempts.length, 1)
            assert.equal(fixture.oauthAttempts[0].loginHint, address || undefined)
            assert.deepEqual(fixture.oauthAttempts[0].capabilities,
              ['gmail.read', 'gmail.compose', 'gmail.send', 'gmail.modify'])
            assert.equal(fixture.connectAttempts.length, 0)
          } finally { await close() }
        })
      }
    }
  }

  await check('a failed Google launch stays in the dialog and can be retried', async () => {
    const fixture = createOnboardingFixtures({ google: true, failGoogleStart: true })
    const { close, page } = await newPage(fixture)
    try {
      await page.route('https://accounts.google.com/**', (route) => route.fulfill({ body: 'Google consent' }))
      await page.goto(`${adminUrl}/admin/email-addresses`, { timeout: 120_000 })
      await page.getByRole('button', { name: 'Hide help', exact: true }).click()
      await page.getByRole('button', { name: 'Add address', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Connect email' })
      await dialog.getByPlaceholder('name@company.com').fill('unfinished-address')
      await dialog.getByRole('button', { name: 'Google', exact: true }).click()
      await dialog.getByText('Connection wasn’t completed. Please try again.', { exact: true }).waitFor()
      await dialog.getByRole('button', { name: 'Google', exact: true }).click()
      await page.waitForURL('https://accounts.google.com/**')
      assert.equal(fixture.oauthAttempts.length, 2)
      assert.equal(fixture.oauthAttempts[1].loginHint, undefined)
    } finally { await close() }
  })
}
