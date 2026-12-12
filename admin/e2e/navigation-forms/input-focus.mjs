import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { webkit } from 'playwright-core'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { verifyProductInputs } from './input-focus-products.mjs'

const boundaryOnly = process.argv.includes('--boundary-only')
const before = process.argv.includes('--before')
const artifacts = resolve(process.env.NESSIE_FOCUS_ARTIFACTS_DIR ?? '../.artifacts/input-focus')
await mkdir(artifacts, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_PAIRING_E2E_FIXTURE: '1' } })
let browser
const results = []
const errors = []
const failures = []
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const check = (actual, expected, message) => {
  try { assert.deepEqual(actual, expected, message) } catch (error) { failures.push(String(error)) }
}
const focused = (field) => field.evaluate((element) => document.activeElement === element)
const type = async (page, field, value) => {
  await field.click()
  await page.keyboard.type(value, { delay: 15 })
  check(await focused(field), true, 'Typing retains focus: ' + value)
}
try {
  browser = process.argv.includes('--webkit') ? await webkit.launch({ headless: true }) : await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1000 },
      locale: 'en-GB', hasTouch: width === 390 })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const kind of ['dialog', 'sheet']) {
      for (const last of ['editable', 'summary', 'frame', 'protected-frame']) {
        await page.goto(`${ADMIN_URL}/e2e/navigation-forms/index.html?surface=focus&kind=${kind}&last=${last}`)
        const opener = page.getByRole('button', { name: 'Open editor', exact: true })
        await page.getByLabel('Outside field').click()
        await page.keyboard.press('Tab')
        check(await focused(opener), true, 'The opening button is reached by native Tab')
        await page.keyboard.press('Enter')
        const panel = page.getByRole('dialog', { name: kind === 'sheet' ? 'Shared sheet' : 'Shared dialog', exact: true })
        await panel.waitFor()
        const close = panel.getByRole('button', { name: 'Close', exact: true })
        const edge = last === 'editable' ? panel.getByRole('textbox', { name: 'Edit message Markdown', exact: true })
          : last === 'summary' ? panel.locator('summary') : panel.locator('iframe')
        await page.keyboard.press('Shift+Tab')
        const edgeFocused = await focused(edge)
        check(edgeFocused, true, `${kind} Shift+Tab reaches final ${last} at ${width}px`)
        results.push({ width, kind, last, edgeFocused })
        await page.screenshot({ path: resolve(artifacts, `${kind}-${last}-${before ? 'before' : 'after'}-${width}.png`) })
        if (edgeFocused) {
          if (last === 'frame' || last === 'protected-frame') {
            if (last === 'protected-frame') check(await edge.getAttribute('sandbox'), '',
              'The protected frame has an opaque origin')
            const nested = edge.contentFrame().getByLabel('Inner field')
            await nested.click()
            await page.keyboard.type('Frame text')
            check(await nested.inputValue(), 'Frame text', 'Frame inputs accept native pointer typing')
          }
          await page.keyboard.press('Tab')
          check(await focused(close), true, 'Tab wraps from final ' + last)
        }
        if (last === 'summary' && !boundaryOnly) {
          await edge.click()
          await type(page, panel.getByLabel('Extra field'), 'Disclosure input')
          check(await panel.getByLabel('Extra field').inputValue(), 'Disclosure input', 'Opened disclosure fields remain editable')
          await edge.click()
        }
        if (boundaryOnly || last !== 'editable') {
          await close.click()
          check(await focused(opener), true, 'Closing restores the opening control')
          continue
        }
        for (const [label, value] of [['text', 'Příliš žluťoučký'], ['email', 'alex@example.test'],
          ['url', 'https://example.test/form'], ['tel', '+420123456789'], ['password', 'sample-password'],
          ['search', 'find something'], ['number', '42']]) {
          const field = panel.getByLabel(label + ' field', { exact: true })
          await type(page, field, value)
          check(await field.inputValue(), value, label + ' preserves keyboard input')
        }
        await type(page, panel.getByLabel('Multiline field'), 'First line')
        await page.keyboard.press('Enter')
        await page.keyboard.type('Second line')
        check(await panel.getByLabel('Multiline field').inputValue(), 'First line\nSecond line', 'Multiline typing')
        for (const [label, value] of [['date', '2026-11-09'], ['time', '12:34']]) {
          const field = panel.getByLabel(label + ' field', { exact: true })
          await field.click()
          check(await focused(field), true, label + ' takes native pointer focus')
          await field.fill(value)
          check(await field.inputValue(), value, label + ' accepts its native value')
        }
        const choice = panel.getByLabel('Choice field')
        await choice.selectOption('two')
        check(await choice.inputValue(), 'two', 'Select remains usable')
        const file = panel.getByLabel('File field')
        const chooser = page.waitForEvent('filechooser')
        await file.click()
        await (await chooser).setFiles({ name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('sample') })
        check(await file.evaluate((input) => input.files[0].name), 'sample.txt', 'Native file selection')
        await panel.getByLabel('Checkbox field').click()
        check(await panel.getByLabel('Checkbox field').isChecked(), true, 'Checkbox accepts a click')
        await panel.getByRole('button', { name: 'Choose person', exact: true }).click()
        const search = page.getByRole('listbox').getByRole('textbox')
        await type(page, search, 'Sofia')
        await page.getByRole('listbox').getByRole('button', { name: /Sofia Example/ }).click()
        await panel.getByRole('button', { name: 'Sofia Example', exact: true }).waitFor()
        const tokens = panel.getByRole('combobox', { name: 'Labels', exact: true })
        await type(page, tokens, 'First label')
        await page.getByRole('option').filter({ hasText: 'Create' }).click()
        await page.keyboard.press('Escape')
        const other = panel.getByLabel('text field', { exact: true })
        await other.click()
        await page.evaluate(() => window.focusFixture.completeCreation())
        await panel.locator('[data-token-id="First label"]').waitFor()
        check(await focused(other), true, 'Async label creation does not steal another field’s focus')
        await type(page, tokens, 'Second label')
        await page.getByRole('option').filter({ hasText: 'Create' }).click()
        await page.keyboard.press('ControlOrMeta+A')
        await page.keyboard.type('Newer search')
        await page.evaluate(() => window.focusFixture.completeCreation())
        await panel.locator('[data-token-id="Second label"]').waitFor()
        check(await tokens.inputValue(), 'Newer search', 'An old label creation preserves a newer query')
        await page.keyboard.press('Escape')
        await type(page, panel.getByRole('textbox', { name: 'Rich description', exact: true }), 'Rich text')
        await type(page, panel.getByRole('textbox', { name: 'Message composer', exact: true }), 'Message text')
        await type(page, edge, 'Edited message')
        check(await page.evaluate(() => window.focusFixture.values().markdown), 'Edited message', 'Message editor updates')
        const transient = panel.getByLabel('Transient field')
        await transient.click()
        await page.evaluate(() => window.focusFixture.disable())
        await page.waitForFunction(() => document.activeElement?.matches('[role="dialog"]'))
        await type(page, panel.getByLabel('text field', { exact: true }), ' works')
        await page.evaluate(() => window.focusFixture.enable())
        await transient.click()
        await page.evaluate(() => window.focusFixture.remove())
        await page.waitForFunction(() => document.activeElement?.matches('[role="dialog"]'))
        await panel.getByRole('button', { name: 'Open blocking editor', exact: true }).click()
        const blocking = page.getByRole('dialog', { name: 'Blocking editor', exact: true })
        await type(page, blocking.getByLabel('Blocking field'), 'Nested input')
        await page.keyboard.press('Escape')
        await blocking.waitFor({ state: 'hidden' })
        check(await panel.isVisible(), true, 'Escape closes only the blocking dialog')
        await type(page, panel.getByLabel('email field', { exact: true }), '.retained')
        await close.click()
        check(await focused(opener), true, 'Focus returns after editing')
        console.log(`PASS shared ${kind} inputs at ${width}px`)
      }
    }
    if (!boundaryOnly) await verifyProductInputs({ page, check, width })
    await context.close()
  }
  assert.deepEqual(errors, [], 'No browser runtime errors')
  assert.deepEqual(failures, [], 'All native focus paths pass')
} finally {
  await writeFile(resolve(artifacts, 'results.json'), JSON.stringify({ revision, results, errors, failures }, null, 2))
  await browser?.close()
  await stopProcess(admin)
}
