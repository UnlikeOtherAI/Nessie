import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'

const ports = resolveDevPorts()
const origin = 'http://localhost:' + ports.admin
const artifacts = process.env.SMS_SHOTS_DIR ?? join(homedir(), '.nessie/testing/clients-sms-admin')
await mkdir(artifacts, { recursive: true })
const control = async (body) => {
  const response = await fetch('http://127.0.0.1:' + ports.api + '/__sms-review/control', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  assert.equal(response.status, 200)
  return (await response.json()).data
}

await control({ reset: true, telephoneReview: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const errors = []
const rejectedCodes = []
let activePage
try {
  for (const width of [390, 1280]) {
    await control({ reset: true, telephoneReview: true })
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 },
      locale: 'en-GB' })
    activePage = page
    await page.route('https://unlikeotherai.com/_metrics/v1/collect/nessie', (route) =>
      route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': origin } }))
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('response', (response) => {
      if (response.status() === 409
        && new URL(response.url()).pathname === '/api/v1/comms/voice/telephone/profile/verify') {
        rejectedCodes.push(response.url())
      }
    })
    page.setDefaultTimeout(20000)
    page.setDefaultNavigationTimeout(60000)
    await page.goto(origin + '/settings/profile')
    await page.getByRole('heading', { name: 'Profile', exact: true }).waitFor()
    const section = page.locator('section.settings-group').filter({
      has: page.getByRole('heading', { name: 'Telephone number', exact: true }),
    })
    const number = section.getByRole('textbox', { name: /^Number\b/ })
    await number.fill('+447700900999')
    await page.getByRole('button', { name: 'Save number', exact: true }).click()
    await page.getByText('+447700900999', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Verify my number', exact: true }).count(), 0,
      'No verification action without a same-country sender')
    await section.getByText('A team text number in the same country is needed to verify.')
      .waitFor()
    assert.equal(await section.getByText('Your existing verified number stays active until this number is verified.')
      .count(), 0, 'A first number has no older verified number to preserve')
    await section.screenshot({ path: join(artifacts, `telephone-no-sender-${width}.png`),
      animations: 'disabled' })

    await control({ telephoneSenderReady: true })
    if (width === 390) {
      await page.reload()
      await page.getByRole('button', { name: 'Verify my number', exact: true }).click()
    } else {
      const start = await page.request.post(origin + '/api/v1/comms/voice/telephone/profile/start', {
        data: { number: '+447700900999' },
      })
      assert.equal(start.status(), 200)
      const { data: { challengeId } } = await start.json()
      await page.goto(origin + '/settings/profile#telephoneChallenge=' + challengeId)
      await page.waitForURL(origin + '/settings/profile')
    }
    const code = section.getByRole('textbox', { name: /^Six-digit code\b/ })
    await code.fill('000000')
    await page.getByRole('button', { name: 'Confirm code', exact: true }).click()
    await section.getByText('Could not verify the code. Check it or request a new one.').waitFor()
    await code.fill('123456')
    await page.getByRole('button', { name: 'Confirm code', exact: true }).click()
    await page.getByText('Verified', { exact: true }).waitFor()
    assert.equal(await section.getByText('Could not verify the code. Check it or request a new one.').count(), 0)
    assert.equal(await section.getByRole('button', { name: 'Verify my number', exact: true }).count(), 0,
      'Verified number does not offer another code')
    assert.equal(await section.getByRole('button', { name: 'Remove', exact: true }).count(), 1,
      'Verified number can still be removed')
    await Promise.all([page.waitForResponse((response) => response.url().endsWith('/visibility')
      && response.status() === 200), page.getByRole('switch', { name: 'Visible to colleagues' }).click()])
    await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="Visible to colleagues"]')
      ?.getAttribute('aria-checked') === 'true')
    assert.equal(await page.getByRole('switch', { name: 'Visible to colleagues' }).getAttribute('aria-checked'), 'true')
    await page.reload()
    assert.equal(await page.getByRole('switch', { name: 'Visible to colleagues' }).getAttribute('aria-checked'), 'true',
      'Colleague visibility persists')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Profile fits the viewport')
    assert.ok(await section.evaluate((element) => element.scrollWidth <= element.clientWidth),
      'Telephone settings fit the viewport')
    await section.screenshot({ path: join(artifacts, `telephone-verified-${width}.png`),
      animations: 'disabled' })
    await control({ seedCall: true })
    await page.reload()
    await page.getByRole('heading', { name: 'My calls', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Call history', exact: true }).click()
    await page.getByText('Hello, this is your assistant.', { exact: false }).waitFor()
    await section.evaluate((element) => element.scrollIntoView({ block: 'start' }))
    await page.screenshot({ path: join(artifacts, `telephone-profile-history-${width}.png`),
      fullPage: true, animations: 'disabled' })
    const calls = (await control({})).telephoneCalls
    assert.equal(calls.filter((call) => call.path.endsWith('/start')).length, 1)
    assert.equal(calls.filter((call) => call.path.endsWith('/verify')).length, 2)
    assert.equal(calls.filter((call) => call.path.endsWith('/visibility')).length, 1)
    await page.close()
  }
  const expectedConflict = 'Failed to load resource: the server responded with a status of 409 (Conflict)'
  assert.equal(rejectedCodes.length, 2, 'One rejected code per viewport')
  assert.equal(errors.filter((error) => error === expectedConflict).length, rejectedCodes.length)
  assert.deepEqual(errors.filter((error) => error !== expectedConflict), [])
  console.log('PASS personal telephone enrollment, verification, visibility and phone/desktop layout')
} catch (error) {
  if (activePage) {
    console.error('Profile URL:', activePage.url())
    console.error('Visible content:', (await activePage.locator('body').innerText().catch(() => '')).slice(0, 1800))
    console.error('Browser errors:', errors)
    await activePage.screenshot({ path: join(artifacts, 'telephone-profile-failure.png'),
      fullPage: true }).catch(() => {})
  }
  throw error
} finally {
  await control({ reset: true })
  await browser.close()
}
