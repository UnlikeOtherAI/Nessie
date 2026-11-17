import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const evidence = process.env.SITE_AGENT_GESTURE_EVIDENCE_DIR
if (!evidence || !process.env.CHROMIUM_PATH) throw new Error('Set SITE_AGENT_GESTURE_EVIDENCE_DIR and CHROMIUM_PATH.')
const where = relative(resolve(root, '..'), resolve(evidence))
if (!where || (!where.startsWith('..') && !isAbsolute(where))) throw new Error('Evidence must be outside the worktree.')
await mkdir(evidence, { recursive: true })
const server = await createServer({ configFile: resolve(root, 'vite.config.ts'), root,
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false }, logLevel: 'error' })
let browser
let activePage
let activeErrors = []
const receipts = []
try {
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = withShellBoot(await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true }))
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' })
    activePage = page
    const errors = []
    activeErrors = errors
    page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
    await page.goto(`${origin}/e2e/site-agent-gestures/index.html`)
    await page.getByRole('option', { name: 'Plan', exact: true }).waitFor()
    const inspect = async () => {
      // Previous actions may scroll a control into view. Lease the painted viewport after its scroll events.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      return page.evaluate(() => window.siteAgentGestureFixture.tools.inspect())
    }
    const execute = (name, args) => page.evaluate(({ name, args }) =>
      window.siteAgentGestureFixture.tools.execute(name, args), { name, args })
    const find = async (name) => {
      const snapshot = await inspect()
      const control = snapshot.value.controls.find((item) => item.name === name)
      assert.ok(control, `Missing ${name}`)
      return control
    }
    const click = async (name, options = {}, status = 'dispatched') => {
      const result = await execute('page_click', { ref: (await find(name)).ref, ...options })
      assert.equal(result.status, status, JSON.stringify(result))
    }
    const initial = await inspect()
    assert.ok(initial.value.controls.some(({ name }) => name === 'Folder background'), 'Inline listbox must not cover other page controls')
    assert.ok(!JSON.stringify(initial).includes('PRIVATE_GESTURE_SENTINEL'))
    assert.deepEqual((await find('Plan')).gestures, ['primary', 'double', 'context'])
    assert.deepEqual((await find('Plan')).modifiers, ['shift', 'control', 'meta'])
    await click('Plan')
    assert.equal(await page.getByTestId('opened').innerText(), '0', 'A primary click selects without desktop opening')
    await click('Plan', { gesture: 'double' }, 'outcome_unknown')
    assert.equal(await page.getByTestId('opened').innerText(), '1',
      'The detail-2 click opens once before the changed Finder root safely stops the remaining compound gesture')
    await click('Notes', { modifiers: { control: true } })
    assert.equal(await page.getByTestId('selection').innerText(), '0,1')
    await click('Outline', { modifiers: { shift: true } })
    assert.equal(await page.getByTestId('selection').innerText(), '1,2')
    await click('Outline', { modifiers: { meta: true } })
    assert.equal(await page.getByTestId('selection').innerText(), '1')
    assert.equal(await page.getByTestId('opened').innerText(), '1', 'Modifier selection must not open a document')
    await click('Shared double action', { gesture: 'double' })
    assert.equal(await page.getByTestId('doubled').innerText(), '1', 'Actual shared onDoubleClick owner fires once')
    await click('Folder background', { gesture: 'context' })
    assert.equal(await page.getByTestId('background').innerText(), '1')
    await click('Primary only', { gesture: 'context' }, 'unsupported')
    await click('Primary only', { modifiers: { control: true } }, 'unsupported')
    await click('Disabled gesture', { gesture: 'double' }, 'failed')
    const stale = (await find('Plan')).ref
    await page.evaluate(() => window.siteAgentGestureFixture.tools.invalidate())
    assert.equal((await execute('page_click', { ref: stale, gesture: 'context' })).status, 'failed')
    const aborted = await page.evaluate(async () => {
      const tools = window.siteAgentGestureFixture.tools
      const snapshot = await tools.inspect()
      return tools.execute('page_click', { ref: snapshot.value.controls.find(({ name }) => name === 'Plan').ref,
        gesture: 'double' }, AbortSignal.abort())
    })
    assert.equal(aborted.status, 'failed')
    await click('Plan', { gesture: 'context' })
    await page.getByRole('menuitem', { name: /^Rename/ }).waitFor()
    const menu = await inspect()
    assert.ok(!menu.value.controls.some(({ name }) => name === 'Notify'), 'Context menu is the foreground surface')
    await page.screenshot({ path: resolve(evidence, `finder-menu-${width}.png`), fullPage: true })
    await click(menu.value.controls.find(({ role, name }) => role === 'menuitem' && name.startsWith('Rename')).name)
    await page.getByRole('textbox', { name: 'Name', exact: true }).waitFor()
    const field = await find('Name')
    const renamed = await execute('page_fill', { fields: [{ ref: field.ref, value: 'Renamed plan' }] })
    assert.equal(renamed.status, 'dispatched', JSON.stringify(renamed))
    assert.equal(await page.getByRole('textbox', { name: 'Name', exact: true }).inputValue(), 'Renamed plan')
    const editedField = await find('Name')
    assert.equal((await execute('page_blur', { ref: editedField.ref })).status, 'dispatched')
    await page.getByRole('option', { name: 'Renamed plan', exact: true }).waitFor()
    assert.deepEqual((await find('Notify')).state, { checked: false, indeterminate: false })
    assert.deepEqual((await find('Partial choice')).state, { checked: false, indeterminate: true })
    assert.deepEqual((await find('Details tab')).state, { selected: false })
    assert.deepEqual((await find('Stateful action')).state, { pressed: 'mixed', expanded: false })
    const beforeState = (await inspect()).value.capabilityFingerprint
    await click('Notify'); await click('Details tab')
    assert.equal((await find('Notify')).state.checked, true)
    assert.equal((await find('Details tab')).state.selected, true)
    assert.equal((await inspect()).value.capabilityFingerprint, beforeState,
      'Checkbox and tab selection state is data, not functional schema')
    await click('Queue')
    const focusedSelection = await inspect()
    const selected = focusedSelection.value.controls.find(({ name }) => name === 'Queue')
    assert.ok(selected.operations.includes('blur'), 'The focused select advertises its newly available blur action')
    assert.notEqual(focusedSelection.value.capabilityFingerprint, beforeState,
      'Focus changes the function catalog when blur becomes available')
    assert.equal(selected.options.find(({ value }) => value === 'inbox').selected, true)
    assert.equal((await execute('page_select', { ref: selected.ref, value: 'later' })).status, 'dispatched')
    assert.equal((await find('Queue')).options.find(({ value }) => value === 'later').selected, true)
    assert.equal((await inspect()).value.capabilityFingerprint, focusedSelection.value.capabilityFingerprint,
      'Selection state alone keeps the focused field function catalog unchanged')
    const beforeHuman = await page.getByRole('checkbox', { name: 'Uncontrolled choice', exact: true }).evaluate((node) => node.outerHTML)
    const checkbox = await find('Uncontrolled choice')
    await page.evaluate(() => window.siteAgentGestureFixture.holdAction())
    const pending = execute('page_click', { ref: checkbox.ref })
    await page.waitForFunction(() => window.siteAgentGestureFixture.preparing())
    await page.getByRole('checkbox', { name: 'Uncontrolled choice', exact: true }).click()
    await page.evaluate(() => window.siteAgentGestureFixture.releaseAction())
    assert.deepEqual(await pending, { status: 'failed', error: 'stale_target' })
    assert.equal(await page.getByRole('checkbox', { name: 'Uncontrolled choice', exact: true }).isChecked(), true)
    assert.equal(await page.getByRole('checkbox', { name: 'Uncontrolled choice', exact: true }).evaluate((node) => node.outerHTML),
      beforeHuman, 'The stale-state negative must not rely on an attribute mutation')
    await click('Changing gesture owner', { gesture: 'double' }, 'outcome_unknown')
    await click('Retiring gesture page', { gesture: 'double' }, 'outcome_unknown')
    assert.notEqual(await page.getByTestId('info').innerText(), 'UNSAFE_DOUBLE_SENTINEL')
    await click('Recipients')
    let suggestions = await inspect()
    const recipient = suggestions.value.controls.find(({ role, name }) => role === 'button' && name.includes('Picker recipient'))
    assert.ok(recipient)
    assert.equal((await execute('page_click', { ref: recipient.ref })).status, 'dispatched')
    await page.waitForFunction(() => document.querySelector('[aria-label="Recipient state"]').value === 'fixture-agent')
    const draft = await find('Mention draft')
    assert.equal((await execute('page_fill', { fields: [{ ref: draft.ref, value: '#Gen' }] })).status, 'dispatched')
    suggestions = await inspect()
    const mention = suggestions.value.controls.find(({ role, name }) => role === 'button' && name.includes('General'))
    assert.ok(mention, JSON.stringify(suggestions))
    assert.equal((await execute('page_click', { ref: mention.ref })).status, 'dispatched')
    await page.waitForFunction(() => document.querySelector('[aria-label="Mention state"]').value.includes('#General'))
    assert.equal(await page.locator('[data-mention-id="general"]').count(), 1)
    await click('Model choice')
    await page.getByRole('listbox', { name: 'Choose a model', exact: true }).waitFor()
    await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
    suggestions = await inspect()
    const model = suggestions.value.controls.find(({ role, name }) => role === 'option' && name.includes('Model B'))
    assert.ok(model, JSON.stringify(suggestions))
    assert.equal((await execute('page_click', { ref: model.ref })).status, 'dispatched')
    await page.waitForFunction(() => document.querySelector('[aria-label="Model state"]').value === 'b')
    await page.getByRole('listbox', { name: 'Choose a model', exact: true }).waitFor({ state: 'hidden' })
    await click('Model choice')
    await page.getByRole('listbox', { name: 'Choose a model', exact: true }).waitFor()
    await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'))
    suggestions = await inspect()
    const link = suggestions.value.controls.find(({ role, name }) => role === 'option' && name.includes('Link a personal subscription'))
    assert.ok(link, JSON.stringify(suggestions))
    assert.equal((await execute('page_click', { ref: link.ref })).status, 'dispatched')
    await page.waitForFunction(() => document.querySelector('[data-testid="subscription-opened"]').textContent === '1')
    await page.screenshot({ path: resolve(evidence, `finder-state-${width}.png`), fullPage: true })
    await page.evaluate(() => window.siteAgentGestureFixture.dispose())
    receipts.push({ width, actualFinderRows: true, actualMenuBuilderAndOverlay: true, doubleOpenedOnce: true,
      shiftControlMetaSelection: true, contextRenameCommitted: true, liveControlState: true,
      recipientMentionAndModelOwnerClicks: true, subscriptionDoorway: true, uncontrolledHumanInputRetiresLease: true,
      unsupportedDisabledPrivateStaleAbortedRefused: true, errors })
    assert.deepEqual(errors, [])
    await page.close()
  }
  await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ sourceSha, browser: browser.version(), receipts,
    note: 'Actual shared Finder rows, selection reducer, menu builder and overlay with synthetic owner state; no live server writes.' }, null, 2))
  console.log('Finder double/context/modifier gestures and observable state passed at 1280/390.')
} catch (error) {
  await activePage?.screenshot({ path: resolve(evidence, 'failure.png'), fullPage: true }).catch(() => undefined)
  await writeFile(resolve(evidence, 'failure.json'), JSON.stringify({ sourceSha, error: String(error), errors: activeErrors,
    text: await activePage?.locator('body').innerText().catch(() => ''),
    snapshot: await activePage?.evaluate(() => window.siteAgentGestureFixture?.tools.inspect()).catch(() => null),
  }, null, 2))
  throw error
} finally { await browser?.close(); await server.close() }
