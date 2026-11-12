import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { webkit } from 'playwright-core'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

// Connecting a program that works in Nessie as you: the Programs tab a
// first-time and a returning person see, the code dialog's three steps, the
// screen ChatGPT or Claude opens, and the doorway from Apps
// (docs/standards/setup-flows.md). Every state is photographed at each width.
const artifacts = process.env.NESSIE_PAIRING_ARTIFACTS_DIR ?? resolve('e2e/screenshots/pair-agent')
await mkdir(artifacts, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_PAIRING_E2E_FIXTURE: '1' } })
const browser = process.argv.includes('--webkit') ? await webkit.launch({ headless: true }) : await launchBrowser()
const results = []
const fixture = `${ADMIN_URL}/e2e/navigation-forms/index.html`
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
    // A picture is taken once the frame after a change has been painted.
    const capture = async (state) => {
      await page.waitForTimeout(300)
      await page.screenshot({ path: resolve(artifacts, `${state}-${width}.png`) })
    }
    const lookups = () => page.evaluate(() => window.formsFixture.calls
      .filter((call) => typeof call === 'string' && call.startsWith('/api/mcp/agent-access/pending?')).length)
    const decisions = () => page.evaluate(() => window.formsFixture.calls
      .filter((call) => call.path === '/api/mcp/agent-access/decide'))
    const dialog = page.getByRole('dialog', { name: 'Connect a program', exact: true })
    const fields = dialog.getByRole('textbox')
    const values = () => fields.evaluateAll((inputs) => inputs.map((input) => input.value))
    // The strip names the step a person is on; the ones behind it are ticked.
    const onStep = async (label, note) => assert.ok(
      (await dialog.locator('[data-step-strip] li[aria-current="step"]').innerText()).includes(label), note ?? label)
    const paste = (index, text) => fields.nth(index).evaluate((input, pasted) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', pasted)
      input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    }, text)
    // A page's body is held until its first reads answer, and a cold dev server can
    // reload the page once: a page is read only after it has stayed on screen.
    const settled = async (locator) => {
      for (let stable = 0; stable < 3;) {
        await locator.waitFor({ timeout: 120_000 })
        await page.waitForTimeout(150)
        stable = await locator.isVisible() ? stable + 1 : 0
      }
    }
    const noSidewaysScroll = async (state) => assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true,
      `${state} fits the ${width}px viewport`)

    // First time: the two steps stand where the list would be, and there is no table and no pager.
    await page.goto(`${fixture}?surface=security&tab=programs`)
    const firstTime = page.getByTestId('programs-first-time')
    await settled(firstTime)
    await firstTime.getByRole('heading', { name: 'Add Nessie to the program', exact: true }).waitFor()
    await firstTime.getByRole('heading', { name: 'Allow it in Nessie', exact: true }).waitFor()
    assert.equal(await page.getByRole('table').count(), 0, 'no empty table stands where the steps are')
    assert.equal(await firstTime.getByTestId('connect-program-guide-link').getAttribute('href'),
      'https://nessie.works/docs/connect')
    assert.match(await firstTime.locator('code').first().innerText(), /\/mcp$/, 'the address to copy is the MCP one')
    assert.equal(await page.getByRole('button', { name: 'Connect a program', exact: true }).count(), 1)
    await noSidewaysScroll('first time')
    await capture('programs-first-time')
    await firstTime.getByTestId('connect-program-step-2').scrollIntoViewIfNeeded()
    await capture('programs-first-time-step-2')

    // Step 1: the code, with where a code comes from and the way out for somebody who has none.
    await page.getByRole('button', { name: 'Connect a program', exact: true }).click()
    await fields.first().waitFor()
    await onStep('Enter the code')
    assert.equal(await dialog.getByTestId('connect-program-dialog-guide').getAttribute('href'),
      'https://nessie.works/docs/connect')
    const next = dialog.getByRole('button', { name: 'Continue', exact: true })
    assert.equal(await next.isDisabled(), true, 'nothing to continue with before a whole code')
    await capture('dialog-code')
    await fields.first().click()
    await page.keyboard.type('wxyz234')
    assert.deepEqual(await values(), [...'WXYZ234', ''], 'lowercase typing fills and advances')
    assert.equal(await next.isDisabled(), true)
    const geometry = await fields.evaluateAll((inputs) => inputs.map((input) => {
      const rect = input.getBoundingClientRect()
      return { width: rect.width, height: rect.height }
    }))
    for (const field of geometry) assert.ok(field.width >= 44 && field.height >= 44, 'each character has a 44px touch target')
    await fields.nth(2).click()
    await page.keyboard.press('Backspace')
    assert.deepEqual(await values(), ['W', 'X', '', 'Z', '2', '3', '4', ''], 'middle deletion preserves the later positions')
    await page.keyboard.type('y')
    assert.equal(await fields.nth(3).evaluate((input) => document.activeElement === input), true)
    await page.keyboard.type('z')
    assert.deepEqual(await values(), [...'WXYZ234', ''], 'typing over a filled position replaces only that position')
    await fields.nth(2).fill('')
    assert.deepEqual(await values(), ['W', 'X', '', 'Z', '2', '3', '4', ''], 'native input deletion also preserves positions')
    await fields.nth(2).fill('y')
    await fields.nth(6).click()
    await page.keyboard.press('Delete')
    assert.deepEqual(await values(), ['W', 'X', 'Y', 'Z', '2', '3', '', ''])
    await paste(5, 'wxyz-2345')
    assert.deepEqual(await values(), [...'WXYZ2345'], 'pasting a formatted code from any position fills all boxes')
    assert.equal(await lookups(), 0, 'a code is looked up only when the person continues')
    assert.equal(await next.isEnabled(), true)
    await capture('dialog-code-typed')

    // Step 2: what the program asked for, with both answers.
    await next.click()
    await dialog.getByText('Fixture pairing program', { exact: true }).waitFor()
    await onStep('Choose what it may do')
    assert.equal(await lookups(), 1)
    await dialog.getByText('Allow this only if you just added Nessie to a program yourself', { exact: false }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Allow', exact: true }).isEnabled(), true)
    assert.equal(await dialog.getByRole('button', { name: 'Don’t allow', exact: true }).isEnabled(), true)
    await capture('dialog-decide')
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
    await dialog.getByRole('alert').waitFor()
    await onStep('Choose what it may do', 'a failed decision stays on the decision')
    await capture('dialog-decide-failed')
    await page.evaluate(() => window.formsFixture.allowWrite())
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()

    // Step 3: connected, and what happens next.
    await dialog.getByRole('heading', { name: 'Fixture pairing program is connected', exact: true }).waitFor()
    await onStep('Done')
    const decision = await decisions()
    assert.equal(decision.at(-1).body.approve, true)
    assert.equal(decision.at(-1).body.userCode, 'WXYZ2345', 'a failed decision kept the code for the retry')
    await capture('dialog-connected')
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })

    // A code that does not work is corrected where it was typed.
    await page.getByRole('button', { name: 'Connect a program', exact: true }).click()
    await fields.first().waitFor()
    assert.deepEqual(await values(), Array(8).fill(''), 'opening the dialog again starts with a fresh code')
    await fields.first().click()
    await page.keyboard.type('zzzz9999')
    await page.keyboard.press('Enter')
    await dialog.getByRole('alert').waitFor()
    await onStep('Enter the code')
    assert.equal(await dialog.getByRole('button', { name: 'Allow', exact: true }).count(), 0)
    await capture('dialog-code-invalid')
    await paste(0, 'wxyz2345')
    assert.equal(await dialog.getByRole('alert').count(), 0, 'a changed code clears the refusal')
    await next.click()
    await dialog.getByRole('button', { name: 'Don’t allow', exact: true }).click()
    await dialog.getByRole('heading', { name: 'Fixture pairing program was not connected', exact: true }).waitFor()
    const refusal = await decisions()
    assert.equal(refusal.at(-1).body.approve, false)
    assert.deepEqual(refusal.at(-1).body.scopes, [])
    await capture('dialog-refused')
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()

    // The program's own link carries its code: the decision opens with the first step behind.
    await page.goto(`${fixture}?surface=security&tab=programs&code=WXYZ2345`)
    await dialog.getByText('Fixture pairing program', { exact: true }).waitFor()
    await onStep('Choose what it may do')
    assert.equal(await dialog.getByRole('textbox').count(), 0, 'a linked code is not retyped')
    assert.equal(new URL(page.url()).searchParams.has('code'), false, 'the single-use code leaves the address')
    await capture('dialog-linked')

    // Returning: the list leads, one action opens the flow, and the same steps follow it.
    await page.goto(`${fixture}?surface=security&tab=programs&programs=returning`)
    const returning = page.getByTestId('programs-returning')
    await settled(returning.getByRole('table'))
    await returning.getByText('Claude Code', { exact: true }).waitFor()
    assert.equal(await page.getByTestId('programs-first-time').count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Connect a program', exact: true }).count(), 1,
      'one way into the flow, not two')
    await returning.getByRole('heading', { name: 'Connect another program', exact: true }).waitFor()
    await noSidewaysScroll('returning')
    await capture('programs-returning')
    await returning.getByTestId('connect-program-step-2').scrollIntoViewIfNeeded()
    await capture('programs-returning-steps')
    await page.getByRole('button', { name: 'Connect a program', exact: true }).click()
    await fields.first().waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })

    // ChatGPT or Claude sends the browser here: the same question in the same words.
    await page.goto(`${fixture}?surface=security&authorize=fixture-request`)
    await dialog.getByRole('heading', { name: 'Choose what it may do', exact: true }).waitFor()
    await dialog.getByText('ChatGPT', { exact: true }).waitFor()
    await dialog.getByText('Allow this only if you just connected Nessie at chatgpt.com', { exact: false }).waitFor()
    assert.equal(await dialog.getByRole('checkbox', { name: 'Message customers' }).isChecked(), false,
      'messaging customers starts unticked')
    await capture('oauth-decide')
    await dialog.getByRole('button', { name: 'Allow', exact: true }).scrollIntoViewIfNeeded()
    await capture('oauth-decide-actions')

    // The doorway on Apps names the home and opens it; it carries none of the flow.
    await page.goto(`${fixture}?surface=apps`)
    const doorway = page.getByTestId('apps-programs-doorway')
    await settled(doorway)
    await doorway.scrollIntoViewIfNeeded()
    assert.equal(await doorway.getByRole('textbox').count(), 0)
    await noSidewaysScroll('apps doorway')
    await capture('apps-doorway')
    await doorway.getByRole('button', { name: 'Set up in Your settings › Security', exact: true }).click()
    await page.waitForFunction(() => location.pathname === '/settings/security'
      && new URLSearchParams(location.search).get('tab') === 'programs')

    // An ordinary input has no code-input click handler: native pointer focus
    // must work through the shared dialog's focus recovery on its own.
    await page.goto(`${fixture}?surface=security`)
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
    results.push({ width, geometry, errors })
    await context.close()
  }
  await writeFile(resolve(artifacts, 'results.json'), JSON.stringify(results, null, 2))
  console.log(`Connect a program passed; screenshots: ${artifacts}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
