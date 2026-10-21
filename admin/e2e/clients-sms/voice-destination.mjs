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
    await voice.getByText('No voice agent', { exact: true }).waitFor()
    await voice.click()
    await page.getByRole('menu', { name: 'Which agent should answer calls?', exact: true })
      .getByRole('menuitem', { name: 'Alex · client assistant', exact: true }).click()
    await voice.getByText('Alex · client assistant', { exact: true }).waitFor()
    await sms.getByText('Alex · client assistant', { exact: true }).waitFor()
    await page.reload()
    await voice.getByText('Alex · client assistant', { exact: true }).waitFor()
    await sms.click()
    await page.getByRole('menu', { name: 'Where should incoming texts go?', exact: true })
      .getByRole('menuitem', { name: 'Clients inbox', exact: true }).click()
    await sms.getByText('Clients inbox', { exact: true }).waitFor()
    await voice.getByText('Alex · client assistant', { exact: true }).waitFor()
    await page.reload()
    await voice.getByText('Alex · client assistant', { exact: true }).waitFor()
    await sms.getByText('Clients inbox', { exact: true }).waitFor()
    await page.goto(origin + '/admin/phone-numbers/' + numberId)
    const calls = page.getByRole('checkbox', { name: 'Allow calls' })
    assert.equal(await calls.isChecked(), false)
    await Promise.all([page.waitForResponse((response) => response.url().endsWith('/voice-service')
      && response.status() === 200), calls.click()])
    await page.reload()
    assert.equal(await calls.isChecked(), true, 'Voice permission can be enabled')
    await sms.getByText('Clients inbox', { exact: true }).waitFor()
    const service = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Voice service', exact: true }),
    }).first()
    await service.getByText('Outbound calls are domestic only.', { exact: false }).waitFor()
    await service.getByText('speech recognition or synthesis may add charges.', { exact: false }).waitFor()
    await service.screenshot({ path: join(artifacts, `voice-service-${width}.png`),
      animations: 'disabled' })
    await Promise.all([page.waitForResponse((response) => response.url().endsWith('/voice-service')
      && response.status() === 200), calls.click()])
    await page.reload()
    assert.equal(await calls.isChecked(), false, 'Voice permission can be disabled')
    await page.goto(origin + '/admin/teams/' + teamId + '/phone-numbers/' + numberId)
    await voice.getByText('Alex · client assistant', { exact: true }).waitFor()
    await sms.getByText('Clients inbox', { exact: true }).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Number detail fits the viewport')
    await page.screenshot({ path: join(artifacts, `voice-destination-${width}.png`),
      fullPage: true, animations: 'disabled' })
    const paths = (await control({})).calls.map((call) => call.path)
    assert.equal(paths.filter((path) => path.endsWith('/voice-agent')).length, 1)
    assert.equal(paths.filter((path) => path.endsWith('/numbers/' + numberId)).length, 1)
  }
}
