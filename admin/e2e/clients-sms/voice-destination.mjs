import assert from 'node:assert/strict'
import { join } from 'node:path'
import { teamId } from './seed.mjs'

const numberId = 'fabd48a1-edf1-4c02-8d96-149f39809735'

/** Independent SMS and voice agent choices on the selected team's existing number detail. */
export const verifyVoiceDestination = async ({ page, origin, artifacts, control }) => {
  for (const width of [390, 1280]) {
    await control({ reset: true })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + '/admin/teams/' + teamId + '/phone-numbers/' + numberId)
    const sms = page.getByRole('button', { name: 'Where should incoming texts go?', exact: true })
    const voice = page.getByRole('button', { name: 'Which agent should answer calls?', exact: true })
    await sms.getByText('Alex · client assistant', { exact: true }).waitFor()
    await voice.getByText('Texts only', { exact: true }).waitFor()
    await voice.click()
    const menu = page.getByRole('menu', { name: 'Which agent should answer calls?', exact: true })
    assert.equal(await menu.getByRole('menuitem').first().innerText(), 'Texts only')
    await menu
      .getByRole('menuitem', { name: 'Alex · client assistant', exact: true }).click()
    await voice.getByText('Alex · client assistant', { exact: true }).waitFor()
    await sms.getByText('Alex · client assistant', { exact: true }).waitFor()
    await page.reload()
    await voice.getByText('Alex · client assistant', { exact: true }).waitFor()
    await voice.click()
    await Promise.all([page.waitForResponse((response) => response.url().endsWith('/voice-agent')
      && response.status() === 200), page.getByRole('menu', {
      name: 'Which agent should answer calls?', exact: true,
    }).getByRole('menuitem', { name: 'Texts only', exact: true }).click()])
    await page.reload()
    await voice.getByText('Texts only', { exact: true }).waitFor()
    await voice.click()
    await Promise.all([page.waitForResponse((response) => response.url().endsWith('/voice-agent')
      && response.status() === 200), page.getByRole('menu', {
      name: 'Which agent should answer calls?', exact: true,
    }).getByRole('menuitem', { name: 'Personal Assistant', exact: true }).click()])
    await page.reload()
    await voice.getByText('Personal Assistant', { exact: true }).waitFor()
    await sms.click()
    await page.getByRole('menu', { name: 'Where should incoming texts go?', exact: true })
      .getByRole('menuitem', { name: 'Clients inbox', exact: true }).click()
    await sms.getByText('Clients inbox', { exact: true }).waitFor()
    await voice.getByText('Personal Assistant', { exact: true }).waitFor()
    await page.reload()
    await voice.getByText('Personal Assistant', { exact: true }).waitFor()
    await sms.getByText('Clients inbox', { exact: true }).waitFor()
    await page.goto(origin + '/admin/phone-numbers/' + numberId)
    assert.equal(await page.getByRole('checkbox', { name: 'Allow calls' }).count(), 0)
    await sms.getByText('Clients inbox', { exact: true }).waitFor()
    const service = page.locator('section').filter({ has: page.getByRole('heading', {
      name: 'Which agent should answer calls?', exact: true,
    }) }).first()
    await service.getByText('No charge to enable. Calls and live audio cost extra.',
      { exact: true }).waitFor()
    assert.equal(await service.getByText(/Ledger/).count(), 0)
    await service.screenshot({ path: join(artifacts, `voice-service-${width}.png`),
      animations: 'disabled' })
    await page.goto(origin + '/admin/teams/' + teamId + '/phone-numbers/' + numberId)
    await voice.getByText('Personal Assistant', { exact: true }).waitFor()
    await sms.getByText('Clients inbox', { exact: true }).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Number detail fits the viewport')
    await page.screenshot({ path: join(artifacts, `voice-destination-${width}.png`),
      fullPage: true, animations: 'disabled' })
    const paths = (await control({})).calls.map((call) => call.path)
    assert.equal(paths.filter((path) => path.endsWith('/voice-agent')).length, 3)
    assert.equal(paths.filter((path) => path.endsWith('/numbers/' + numberId)).length, 1)
  }
}
