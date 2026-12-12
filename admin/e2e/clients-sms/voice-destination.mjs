import assert from 'node:assert/strict'
import { join } from 'node:path'
import { teamId } from './seed.mjs'

const numberId = 'fabd48a1-edf1-4c02-8d96-149f39809735'

/** Scope is chosen first; text and call responders persist independently. */
export const verifyVoiceDestination = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) {
    await control({ reset: true })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + '/admin/teams/' + teamId + '/phone-numbers/' + numberId)
    const owner = page.getByRole('button', { name: 'Who owns this number?', exact: true })
    const sms = page.getByRole('button', { name: 'Where should incoming texts go?', exact: true })
    const voice = page.getByRole('button', { name: 'Which agent should answer calls?', exact: true })
    await owner.getByText('Team number', { exact: true }).waitFor()
    await voice.getByText('Texts only', { exact: true }).waitFor()
    await voice.click()
    const voiceMenu = page.getByRole('menu', { name: 'Which agent should answer calls?', exact: true })
    assert.equal(await voiceMenu.getByRole('menuitem').first().innerText(), 'Texts only')
    assert.equal(await voiceMenu.getByRole('menuitem', { name: /Personal Assistant/ }).count(), 0)
    await page.keyboard.press('Escape')

    await owner.click()
    await Promise.all([page.waitForResponse((response) => response.url().endsWith('/owner')
      && response.status() === 200), page.getByRole('menu', { name: 'Who owns this number?', exact: true })
      .getByRole('menuitem', { name: 'My personal number', exact: true }).click()])
    await owner.getByText('Personal · Alex Example', { exact: true }).waitFor()
    await sms.getByText('Choose who replies', { exact: true }).waitFor()
    await sms.click()
    await page.getByRole('menu', { name: 'Where should incoming texts go?', exact: true })
      .getByRole('menuitem', { name: 'Alex Example’s Personal Assistant', exact: true }).click()
    await sms.getByText('Alex Example’s Personal Assistant', { exact: true }).waitFor()
    await page.goto(origin + '/admin/teams/' + teamId + '?tab=phoneNumbers')
    const personalRow = page.getByRole('row', { name: /Sales/ })
    try {
      await personalRow.getByText('Personal · Alex Example', { exact: true }).waitFor()
    } catch (error) {
      console.error('Number list did not load:', await page.locator('body').innerText())
      throw error
    }
    await page.screenshot({ path: join(artifacts, `voice-team-list-${width}.png`),
      fullPage: true, animations: 'disabled' })
    const responderLabels = await personalRow.getByText('Alex Example’s Personal Assistant', { exact: true }).all()
    assert.ok((await Promise.all(responderLabels.map((label) => label.isVisible()))).some(Boolean))
    assert.equal(await personalRow.getByText('Clients inbox', { exact: true }).count(), 0)
    await page.goto(origin + '/admin/teams/' + teamId + '/phone-numbers/' + numberId)
    await sms.click()
    await page.getByRole('menu', { name: 'Where should incoming texts go?', exact: true })
      .getByRole('menuitem', { name: 'Alex · client assistant', exact: true }).click()
    await sms.getByText('Alex · client assistant', { exact: true }).waitFor()

    await voice.click()
    await voiceMenu.getByRole('menuitem', { name: 'Alex · client assistant', exact: true }).click()
    await voice.getByText('Alex · client assistant', { exact: true }).waitFor()
    await page.reload()
    await voice.getByText('Alex · client assistant', { exact: true }).waitFor()
    await sms.getByText('Alex · client assistant', { exact: true }).waitFor()
    await page.getByText('No calls yet.', { exact: true }).waitFor()
    await page.getByLabel('Number to call').fill('+447700900123')
    await page.getByRole('button', { name: 'Call', exact: true }).click()
    await page.getByRole('row').filter({ hasText: '+447700900123' })
      .getByText('Ringing', { exact: true }).first().waitFor({ state: 'attached' })
    await page.getByRole('heading', { name: 'Calls', exact: true }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(artifacts, `voice-calls-${width}.png`),
      fullPage: true, animations: 'disabled' })
    await page.getByRole('button', { name: 'Call history', exact: true }).click()
    await page.getByText('Hello, this is your assistant.', { exact: false }).waitFor()
    await page.getByText('Caller speech and playback are not recorded.', { exact: false }).waitFor()
    await control({ connectCall: true })
    await page.reload()
    await page.getByRole('button', { name: 'Transfer', exact: true }).click()
    await page.getByLabel('Transfer to').fill('+447700900456')
    await page.getByRole('button', { name: 'Transfer', exact: true }).last().click()
    await page.getByText('Transferred to +447700900456', { exact: true }).waitFor()
    await page.screenshot({ path: join(artifacts, `voice-transfer-${width}.png`),
      fullPage: true, animations: 'disabled' })
    await voice.click()
    await Promise.all([page.waitForResponse((response) => response.url().endsWith('/voice-agent')
      && response.status() === 200), voiceMenu.getByRole('menuitem', { name: 'Texts only', exact: true }).click()])
    await page.reload()
    await voice.getByText('Texts only', { exact: true }).waitFor()
    await voice.click()
    await Promise.all([page.waitForResponse((response) => response.url().endsWith('/voice-agent')
      && response.status() === 200), voiceMenu.getByRole('menuitem', {
      name: 'Alex Example’s Personal Assistant', exact: true,
    }).click()])
    await page.reload()
    await voice.getByText('Alex Example’s Personal Assistant', { exact: true }).waitFor()
    await sms.getByText('Alex · client assistant', { exact: true }).waitFor()
    await page.goto(origin + '/admin/phone-numbers/' + numberId)
    assert.equal(await page.getByRole('checkbox', { name: 'Allow calls' }).count(), 0)
    await owner.getByText('Personal · Alex Example', { exact: true }).waitFor()
    await voice.getByText('Alex Example’s Personal Assistant', { exact: true }).waitFor()
    const service = page.locator('section').filter({ has: page.getByRole('heading', {
      name: 'Which agent should answer calls?', exact: true,
    }) }).first()
    await service.getByText('No charge to enable. Calls and live audio are billed per minute; model use is billed by tokens.',
      { exact: true }).waitFor()
    assert.equal(await service.getByText(/Ledger/).count(), 0)
    await service.screenshot({ path: join(artifacts, `voice-service-${width}.png`),
      animations: 'disabled' })
    await page.goto(origin + '/admin/teams/' + teamId + '/phone-numbers/' + numberId)
    await owner.getByText('Personal · Alex Example', { exact: true }).waitFor()
    await voice.getByText('Alex Example’s Personal Assistant', { exact: true }).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Number detail fits the viewport')
    await page.screenshot({ path: join(artifacts, `voice-destination-${width}.png`),
      fullPage: true, animations: 'disabled' })

    await owner.click()
    await page.getByRole('menu', { name: 'Who owns this number?', exact: true })
      .getByRole('menuitem', { name: 'Team number', exact: true }).click()
    await owner.getByText('Team number', { exact: true }).waitFor()
    await owner.click()
    await page.getByRole('menu', { name: 'Who owns this number?', exact: true })
      .getByRole('menuitem', { name: 'Another teammate’s number', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Another teammate’s number', exact: true })
    await dialog.getByPlaceholder('Search teammates').fill('Sofia')
    await dialog.getByText('Sofia Rossi', { exact: true }).click()
    await dialog.getByRole('button', { name: 'Assign number', exact: true }).click()
    await owner.getByText('Personal · Sofia Rossi', { exact: true }).waitFor()
    await voice.getByText('Texts only', { exact: true }).waitFor()
    const paths = (await control({})).calls.map((call) => call.path)
    assert.equal(paths.filter((path) => path.endsWith('/voice-agent')).length, 3)
    assert.equal(paths.filter((path) => path.endsWith('/owner')).length, 3)
    assert.equal(paths.filter((path) => path.endsWith('/numbers/' + numberId)).length, 2)
  }
}
