import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { webkit } from 'playwright-core'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const before = process.argv.includes('--before')
const artifacts = process.env.NESSIE_PAIRING_ARTIFACTS_DIR ?? resolve('e2e/screenshots/pair-agent')
await mkdir(artifacts, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_PAIRING_E2E_FIXTURE: '1' } })
const browser = process.argv.includes('--webkit') ? await webkit.launch({ headless: true }) : await launchBrowser()
const results = []
try {
  for (const width of [1280, 768, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 1000 }, hasTouch: width < 1000,
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => { errors.push(String(error)); console.error(String(error)) })
    page.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=security&tab=programs`)
    await page.getByRole('button', { name: 'Pair an agent', exact: true }).click({ timeout: 120_000 })
    const dialog = page.getByRole('dialog', { name: 'Pair an agent', exact: true })
    const fields = dialog.getByRole('textbox')
    await fields.first().waitFor()
    if (before) await page.evaluate(() => {
      window.pairingFocusEvents = []
      for (const name of ['mousedown', 'click', 'focusin', 'focusout', 'keydown', 'input']) document.addEventListener(name, (event) => {
        window.pairingFocusEvents.push({ name, target: event.target.outerHTML?.slice(0, 160), key: event.key,
          prevented: event.defaultPrevented })
      }, true)
    })
    const capture = (state) => page.screenshot({ path: resolve(artifacts, `${state}-${before ? 'before' : 'after'}-${width}.png`) })
    await capture('empty')
    await fields.first().click()
    await page.keyboard.type('wxyz234')
    if (!before) assert.equal(await page.evaluate(() => window.formsFixture.calls
      .filter((call) => typeof call === 'string' && call.startsWith('/api/v1/integrations/mcp/agent-access/pending?')).length), 0)
    await page.keyboard.type('5')
    const values = () => fields.evaluateAll((inputs) => inputs.map((input) => input.value))
    const typed = await values()
    const geometry = await fields.evaluateAll((inputs) => inputs.map((input) => {
      const rect = input.getBoundingClientRect()
      return { width: rect.width, height: rect.height, type: input.type, focused: document.activeElement === input }
    }))
    results.push({ width, typed, geometry, errors, focus: before ? await page.evaluate(() => ({
      active: document.activeElement.outerHTML.slice(0, 200), events: window.pairingFocusEvents,
    })) : undefined })
    if (before) {
      console.log(JSON.stringify(results.at(-1)))
      await capture('typed')
      await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=security&tab=programs&code=WXYZ2345`)
      await dialog.getByText('Fixture pairing program', { exact: true }).waitFor()
      await capture('review')
      await context.close()
      continue
    }
    assert.deepEqual(typed, [...'WXYZ2345'], 'lowercase typing fills and advances across all eight positions')
    for (const field of geometry) assert.ok(field.width >= 44 && field.height >= 44, 'each character has a 44px touch target')
    await dialog.getByText('Fixture pairing program', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Allow', exact: true }).isEnabled(), true)
    assert.equal(await dialog.getByRole('button', { name: 'Don’t allow', exact: true }).isEnabled(), true)
    await dialog.getByText(/Manage Dev work and computers/).first().waitFor()
    await capture('typed')

    await fields.nth(2).click()
    await page.keyboard.press('Backspace')
    assert.deepEqual(await values(), ['W', 'X', '', 'Z', '2', '3', '4', '5'], 'middle deletion preserves the later positions')
    assert.equal(await dialog.getByRole('button', { name: 'Allow', exact: true }).count(), 0)
    assert.equal(await dialog.getByRole('button', { name: 'Don’t allow', exact: true }).count(), 0)
    await page.keyboard.type('y')
    assert.deepEqual(await values(), [...'WXYZ2345'], 'focus stays on the cleared position when the review actions disappear')
    assert.equal(await fields.nth(3).evaluate((input) => document.activeElement === input), true)
    await page.keyboard.type('z')
    assert.deepEqual(await values(), [...'WXYZ2345'], 'typing over a filled position replaces only that position')
    await fields.nth(2).fill('')
    assert.deepEqual(await values(), ['W', 'X', '', 'Z', '2', '3', '4', '5'], 'native input deletion also preserves positions')
    await fields.nth(2).fill('y')
    await fields.nth(6).click()
    await page.keyboard.press('Delete')
    assert.deepEqual(await values(), ['W', 'X', 'Y', 'Z', '2', '3', '', '5'])
    await fields.nth(6).fill('4')
    await fields.nth(5).click()
    await fields.nth(5).evaluate((input) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', 'wxyz-2345')
      input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    })
    assert.deepEqual(await values(), [...'WXYZ2345'], 'pasting a formatted code from any position fills all boxes')
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
    await dialog.getByRole('alert').waitFor()
    assert.deepEqual(await values(), [...'WXYZ2345'], 'failed decisions keep the code for retry')
    await capture('failed')
    await page.evaluate(() => window.formsFixture.allowWrite())
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
    await dialog.getByRole('button', { name: 'Done', exact: true }).waitFor()
    const decision = await page.evaluate(() => window.formsFixture.calls.filter((call) => call.path === '/api/v1/integrations/mcp/agent-access/decide'))
    assert.equal(decision.at(-1).body.approve, true)
    assert.equal(decision.at(-1).body.userCode, 'WXYZ2345')
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: 'Pair an agent', exact: true }).click()
    assert.deepEqual(await values(), Array(8).fill(''), 'opening the dialog again starts with a fresh code')
    await fields.first().click()
    await page.keyboard.type('zzzz9999')
    await dialog.getByRole('alert').waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Allow', exact: true }).count(), 0)
    await capture('invalid')
    await fields.first().evaluate((input) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', 'wxyz2345')
      input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    })
    await dialog.getByRole('button', { name: 'Don’t allow', exact: true }).click()
    await dialog.getByRole('button', { name: 'Done', exact: true }).waitFor()
    const refusal = await page.evaluate(() => window.formsFixture.calls.filter((call) => call.path === '/api/v1/integrations/mcp/agent-access/decide'))
    assert.equal(refusal.at(-1).body.approve, false)
    assert.deepEqual(refusal.at(-1).body.scopes, [])
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    // An ordinary input has no code-input click handler: native pointer focus
    // must work through the shared dialog's focus recovery on its own.
    await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=security&tab=devices`)
    await page.getByRole('button', { name: 'Change password', exact: true }).click()
    const passwords = page.getByRole('dialog').locator('input[type="password"]')
    await passwords.first().click()
    await page.keyboard.type('fixture-old')
    assert.equal(await passwords.first().inputValue(), 'fixture-old', 'ordinary modal fields accept pointer focus and typing')
    await passwords.nth(1).click()
    await page.keyboard.type('fixture-next')
    assert.equal(await passwords.nth(1).inputValue(), 'fixture-next', 'focus recovery does not steal a pointer move between fields')
    await passwords.nth(1).evaluate((input) => { input.disabled = true })
    await page.waitForFunction(() => document.activeElement?.matches('[role="dialog"]'),
      undefined, { timeout: 2000 })
    await page.goto(`${ADMIN_URL}/e2e/computers-home/index.html?state=first&add=1&connect=online`)
    const computer = page.getByRole('dialog')
    await computer.getByRole('button', { name: 'Yes, it is installed', exact: true }).click()
    await computer.getByRole('button', { name: 'I have the code', exact: true }).click()
    const digits = computer.getByRole('textbox')
    await digits.first().click()
    await page.keyboard.type('a01234567')
    assert.deepEqual(await digits.evaluateAll((inputs) => inputs.map((input) => input.value)), [...'01234567'])
    assert.equal(await digits.first().getAttribute('inputmode'), 'numeric')
    await digits.nth(3).click()
    await page.keyboard.press('Backspace')
    assert.deepEqual(await digits.evaluateAll((inputs) => inputs.map((input) => input.value)),
      ['0', '1', '2', '', '4', '5', '6', '7'])
    assert.equal(await computer.getByRole('button', { name: 'Continue', exact: true }).isEnabled(), false)
    await page.keyboard.type('3')
    await computer.getByRole('button', { name: 'Continue', exact: true }).click()
    await computer.getByText('Studio Mac', { exact: true }).waitFor()
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(artifacts, `${before ? 'before' : 'after'}-results.json`), JSON.stringify(results, null, 2))
  console.log(`Agent pairing ${before ? 'baseline captured' : 'passed'}; screenshots: ${artifacts}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
