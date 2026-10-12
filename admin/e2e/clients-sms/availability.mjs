import assert from 'node:assert/strict'
import { join } from 'node:path'
import { otherTeamId, teamId } from './seed.mjs'

const SETTINGS = ['TWILIO_ACCOUNT_SID', 'TWILIO_API_KEY_SID', 'TWILIO_API_KEY_SECRET', 'TWILIO_AUTH_TOKEN',
  'NESSIE_SMS_PUBLIC_ORIGIN']
const widths = [1280, 390]
const resize = (page, width) => page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
const noOverflow = async (page) => assert.ok(await page.evaluate(() =>
  document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow')
const smsReads = (calls) => calls.filter((call) => call.path.startsWith('/api/sms/')
  && call.path !== '/api/sms/status')
const shown = (locator) => locator.filter({ visible: true })
/** The Clients doorway: a team with no channel yet offers Add channel, whose SMS card is checked here. */
const openSmsCard = async (page, origin) => {
  await page.goto(origin + '/comms/inbox')
  await shown(page.getByRole('button', { name: 'Add channel', exact: true })).first().click()
  const card = page.getByTestId('add-channel-sms-card')
  await card.waitFor()
  return card
}

/** NAV-01: Phone numbers is a row of the Admin menu itself, at both widths, and it opens the page. */
export const verifyAdminDoorway = async ({ page, origin, artifacts, control }) => {
  await control({ reset: true, role: 'owner', teamId })
  for (const width of widths) {
    await resize(page, width)
    await page.goto(origin + '/admin')
    const row = page.getByRole('link', { name: 'Phone numbers', exact: true })
    await row.first().waitFor()
    await page.screenshot({ path: join(artifacts, 'nav-admin-menu-' + width + '.png'), fullPage: true })
    await row.first().click()
    await page.waitForURL((url) => url.pathname === '/admin/phone-numbers')
    await page.getByRole('heading', { name: 'Phone numbers', exact: true }).first().waitFor()
    await page.getByRole('button', { name: 'Add number', exact: true }).first().waitFor()
    await noOverflow(page)
  }
  await control({ teamId: otherTeamId })
  await resize(page, 1280)
  const card = await openSmsCard(page, origin)
  await page.screenshot({ path: join(artifacts, 'clients-add-channel-sms-1280.png'), fullPage: true })
  await card.getByTestId('add-channel-sms').click()
  await page.waitForURL((url) => url.pathname === '/admin/phone-numbers')
  await control({ role: 'member', teamId })
  await page.goto(origin + '/admin')
  await page.getByRole('link', { name: 'Agents', exact: true }).first().waitFor()
  assert.equal(await page.getByRole('link', { name: 'Phone numbers', exact: true }).count(), 0,
    'A member has no Phone numbers row')
  await control({ reset: true, role: 'owner', teamId })
}

/**
 * A server without the SMS provider: every SMS screen settles into one explanation, nothing polls
 * the reads that can only refuse, and nothing offers to start what cannot be done.
 */
export const verifyUnconfigured = async ({ page, origin, artifacts, control }) => {
  await control({ reset: true, scenario: 'unconfigured', role: 'owner', teamId })
  for (const width of widths) {
    await resize(page, width)
    for (const path of ['/admin/phone-numbers', '/admin/phone-numbers/new',
      '/admin/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735']) {
      await page.goto(origin + path)
      // Add number is a flow over the list, so the list's screen stays mounted beneath it.
      const state = shown(page.getByTestId('sms-not-configured')).last()
      await state.waitFor()
      await state.getByText('SMS isn’t switched on for this organisation yet.', { exact: false }).waitFor()
      for (const name of SETTINGS) assert.equal(await state.getByText(name, { exact: true }).count(), 0)
      assert.equal(await state.getByText('docs/deployment/configuration.md', { exact: false }).count(), 0)
      assert.equal(await shown(page.getByText('Loading…', { exact: true })).count(), 0, path)
      assert.equal(await shown(page.getByRole('button', { name: 'Add number', exact: true })).count(), 0, path)
      assert.equal(await shown(page.getByRole('dialog')).count(), 0, path + ' opens no wizard')
      assert.equal(await shown(page.getByRole('tab')).count(), 0, path + ' offers no tabs')
      await noOverflow(page)
      if (path === '/admin/phone-numbers') {
        await page.screenshot({ path: join(artifacts, 'unconfigured-numbers-' + width + '.png'), fullPage: true })
      }
    }
    await page.goto(origin + '/admin/teams/' + teamId + '?tab=phoneNumbers')
    await shown(page.getByTestId('sms-not-configured')).last()
      .getByText('SMS isn’t set up on this Nessie server yet, so no phone number', { exact: false }).waitFor()
    assert.equal(await page.getByText('TWILIO_ACCOUNT_SID', { exact: true }).count(), 0,
      'A team is not shown the server settings')
    await noOverflow(page)
    await page.screenshot({ path: join(artifacts, 'unconfigured-team-' + width + '.png'), fullPage: true })
  }
  await control({ superAdmin: true })
  await page.goto(origin + '/admin/phone-numbers')
  const operatorState = shown(page.getByTestId('sms-not-configured')).last()
  for (const name of SETTINGS) await operatorState.getByText(name, { exact: true }).waitFor()
  await operatorState.getByText('docs/deployment/configuration.md', { exact: false }).waitFor()
  await control({ superAdmin: false, teamId: otherTeamId })
  await resize(page, 1280)
  const card = await openSmsCard(page, origin)
  await card.getByText('SMS isn’t set up on this Nessie server yet.', { exact: true }).waitFor()
  assert.equal(await card.getByTestId('add-channel-sms').count(), 0, 'No link to a page that cannot help')
  await page.screenshot({ path: join(artifacts, 'unconfigured-clients-sms-card-1280.png'), fullPage: true })
  // Longer than the directory's ten-second refresh: nothing asks again for what cannot be answered.
  await page.waitForTimeout(11000)
  const { calls } = await control({})
  assert.deepEqual(smsReads(calls), [], 'Only the status read reaches the server')
  await control({ reset: true, role: 'owner', teamId })
}

/** Ordinary organisation owners manage numbers without being sent to the provider's console. */
export const verifyOperatorBoundary = async ({ page, origin, artifacts, control }) => {
  await control({ reset: true, role: 'owner', teamId })
  const number = '/admin/phone-numbers/fabd48a1-edf1-4c02-8d96-149f39809735'
  for (const width of widths) {
    await resize(page, width)
    for (const superAdmin of [false, true]) {
      await control({ superAdmin })
      await page.goto(origin + number + '?tab=destinations')
      await page.getByText('Allow outbound destinations for this number', { exact: false }).waitFor()
      assert.equal(await page.getByText('SMS geo permissions affect', { exact: false }).count(), superAdmin ? 1 : 0)
      if (!superAdmin) {
        const country = page.getByLabel('Allow sending to United Kingdom', { exact: true })
        const saved = page.waitForResponse((response) => response.url().endsWith('/destinations') && response.request().method() === 'POST')
        await country.click()
        await saved
        await page.reload()
        await country.waitFor()
        assert.equal(await country.isChecked(), false)
        assert.equal(await country.isDisabled(), false, 'A verified candidate can be enabled before a permission exists')
        const enabled = page.waitForResponse((response) => response.url().endsWith('/destinations') && response.request().method() === 'POST')
        await country.click()
        await enabled
        await page.reload()
        await country.waitFor()
        assert.equal(await country.isChecked(), true)
      }
      await noOverflow(page)
      await page.screenshot({ path: join(artifacts, `destinations-${superAdmin ? 'operator' : 'client'}-${width}.png`), fullPage: true })
      await page.goto(origin + number + '?tab=messaging')
      await page.getByLabel('Queue validity (seconds)', { exact: true }).waitFor()
      assert.equal(await page.getByText('Advanced Opt-Out keywords', { exact: false }).count(), superAdmin ? 1 : 0)
      assert.equal(await page.getByRole('link', { name: 'Twilio Messaging Service settings', exact: true }).count(), superAdmin ? 1 : 0)
      await noOverflow(page)
      await page.screenshot({ path: join(artifacts, `messaging-${superAdmin ? 'operator' : 'client'}-${width}.png`), fullPage: true })
    }
  }
  await control({ reset: true, role: 'owner', teamId })
}
