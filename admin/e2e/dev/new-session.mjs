import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

/**
 * Dev's New session, as its pairing owner uses it (docs/standards/dev-section.md
 * → "Starting a session"): start from the computer's page, land on the
 * session, send a follow-up, interrupt the turn and close it; and each way a
 * start can stop short — waiting on an approval, refused, the assistant busy,
 * the computer offline, a lost answer retried under the same id. Pictures at
 * 1280 and 390 px; local and headless only, never in CI.
 */
const STUDIO = '11111111-0000-4000-8000-000000000001'
const STARTED = '55555555-0000-4000-8000-000000000001'
const CHANNEL = '44444444-0000-4000-8000-000000000001'

/** A header action, wherever the header has room to put it. */
const headerAction = async (page, name) => {
  const button = page.locator('main').getByRole('button', { name, exact: true })
  if (await button.count() && await button.first().isVisible()) return button.first().click()
  await page.locator('main').getByRole('button', { name: 'More page actions' }).first().click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}

const open = async (page, query) => {
  await page.goto(`${ADMIN_URL}/e2e/dev/index.html?page=computer&${query}`, { timeout: 90_000 })
  await page.locator('main').getByText('Top processes', { exact: false }).first().waitFor({ timeout: 60_000 })
}

const fillForm = async (page, {
  folder = 'web', path = 'apps/admin', prompt = 'Fix the failing pricing test.',
} = {}) => {
  await headerAction(page, 'New session')
  const dialog = page.getByRole('dialog', { name: 'New session' })
  await dialog.waitFor()
  await dialog.locator('#dev-new-session-root').selectOption(folder)
  await dialog.locator('#dev-new-session-path').fill(path)
  await dialog.locator('#dev-new-session-prompt').fill(prompt)
  return dialog
}

/** The fixture's address, whether or not this width draws the half it is in. */
const at = (page, path) => page.locator(`main[data-fixture-path="${path}"]`)
  .waitFor({ state: 'attached', timeout: 30_000 })

const sent = (page) => page.evaluate(() => window.sessionStarts)

async function checkStartOptions(page) {
  const refresh = state => page.evaluate(next => window.refreshSessionChoices(next), state)
  const error = 'Could not load the folders and models for a new session.'
  await open(page, 'start=ready&options=retry&outcome=busy')
  await page.locator('main').getByText(error).waitFor()
  await page.locator('main').getByRole('button', { name: 'Retry', exact: true }).click()
  await page.locator('main').getByText(error).waitFor({ state: 'detached' })
  const dialog = await fillForm(page)
  const submit = dialog.getByRole('button', { name: 'Start', exact: true })
  const folder = dialog.locator('#dev-new-session-root')
  assert.equal((await sent(page)).optionReads, 2)
  await refresh('retry')
  await dialog.getByText(error).waitFor()
  assert.ok(await submit.isDisabled())
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
  await dialog.getByText(error).waitFor({ state: 'detached' })
  assert.equal((await sent(page)).optionReads, 4)
  assert.equal(await folder.inputValue(), 'web')
  await refresh('offline')
  await dialog.getByTestId('dev-new-session-unavailable').waitFor()
  assert.ok(await submit.isDisabled())
  await refresh('removed')
  const warning = dialog.getByText('This computer no longer offers web. Pick another folder.')
  await warning.waitFor()
  assert.ok(await submit.isDisabled())
  assert.equal(await folder.inputValue(), 'web')
  assert.equal(await dialog.locator('#dev-new-session-path').inputValue(), 'apps/admin')
  assert.equal(await dialog.locator('#dev-new-session-prompt').inputValue(), 'Fix the failing pricing test.')
  assert.deepEqual((await sent(page)).bodies, [])
  await folder.selectOption('nessie')
  await warning.waitFor({ state: 'detached' })
  await submit.click()
  await dialog.getByTestId('dev-new-session-refused').waitFor()
  const { bodies } = await sent(page)
  assert.equal(bodies.length, 1)
  assert.equal(bodies[0].root, 'nessie')
  assert.match(bodies[0].message, /Studio Mac in nessie\/apps\/admin/u)
  await refresh('gone')
  await dialog.waitFor({ state: 'detached' })
  await refresh('offline')
  await page.locator('main').getByTestId('dev-new-session-unavailable').waitFor()
  assert.equal(await dialog.count(), 0)
}

async function checkStartAgent(page) {
  const refresh = state => page.evaluate(next => window.refreshSessionChoices(next), state)
  await open(page, 'start=ready&catalog=1&options=claude-only&outcome=busy')
  const dialog = await fillForm(page)
  const provider = dialog.locator('#dev-new-session-agent')
  const submit = dialog.getByRole('button', { name: 'Start', exact: true })
  await dialog.getByText('For multi-file review').waitFor()
  assert.ok(await submit.isEnabled())
  // Adding Codex ahead of Claude must not redirect a draft with the provider's default model.
  await refresh('ready')
  assert.equal(await provider.inputValue(), 'claude')
  await refresh('codex-only')
  const warning = dialog.getByText('This computer no longer offers Claude Code. Choose another coding agent.')
  await warning.waitFor()
  assert.equal(await provider.inputValue(), 'claude')
  assert.ok(await submit.isDisabled())
  assert.deepEqual((await sent(page)).bodies, [])
  await refresh('ready')
  await warning.waitFor({ state: 'hidden' })
  assert.equal(await provider.inputValue(), 'claude')
  assert.ok(await submit.isEnabled())
  await dialog.locator('#dev-new-session-model').selectOption('claude-review')
  await dialog.locator('#dev-new-session-effort').selectOption('high')
  await refresh('codex-only')
  await warning.waitFor()
  await provider.selectOption('codex')
  await warning.waitFor({ state: 'hidden' })
  await submit.click()
  await dialog.getByTestId('dev-new-session-refused').waitFor()
  const { bodies } = await sent(page)
  assert.equal(bodies.length, 1)
  assert.deepEqual([bodies[0].agent, bodies[0].model, bodies[0].effort], ['codex', undefined, undefined])
  assert.match(bodies[0].message, /Start a Codex session on Studio Mac in web\/apps\/admin/u)
}

export const checkNewSession = async (browser, output) => {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB',
      viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const shot = (name) => page.screenshot({ animations: 'disabled', fullPage: true,
      path: resolve(output, `new-session-${name}-${width}.png`) })

    // Nobody but the person who paired the computer is offered a start.
    await open(page, 'conversation=managed&working=1')
    assert.equal(await page.getByRole('button', { name: 'New session', exact: true }).count(), 0)

    await checkStartOptions(page)
    await checkStartAgent(page)

    // The main path: start, land on the session, follow up, interrupt, close.
    await open(page, 'start=ready&conversation=managed&working=1')
    let dialog = await fillForm(page)
    await shot('form')
    await dialog.getByRole('button', { name: 'Start', exact: true }).click()
    await at(page, `/dev/${STUDIO}/${STARTED}`)
    const [body] = (await sent(page)).bodies
    assert.equal((await sent(page)).bodies.length, 1, 'one start')
    assert.deepEqual({ root: body.root, path: body.path, prompt: body.prompt },
      { root: 'web', path: 'apps/admin', prompt: 'Fix the failing pricing test.' })
    assert.match(body.message, /Studio Mac in web\/apps\/admin/u, 'the person’s message says what they asked')
    assert.match(body.message, /Fix the failing pricing test\./u)
    await page.getByRole('button', { name: 'Interrupt', exact: true }).waitFor({ timeout: 30_000 })
    await shot('session')
    await page.getByLabel('Message', { exact: true }).fill('Also run the focused gate')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.getByText('Studio Mac queued the message.', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Interrupt', exact: true }).click()
    await page.getByText('Interrupt requested on Studio Mac.', { exact: false }).waitFor()
    await headerAction(page, 'Close')
    await at(page, '/dev')
    assert.deepEqual((await sent(page)).closes, [{ ownerKey: `sha256:${'b'.repeat(64)}`, sessionId: STARTED }])

    await open(page, 'start=ready&catalog=1&outcome=model-refused')
    dialog = await fillForm(page)
    await dialog.locator('#dev-new-session-agent').selectOption('claude')
    await dialog.locator('#dev-new-session-model').selectOption('claude-review')
    await dialog.locator('#dev-new-session-effort').selectOption('high')
    await dialog.getByText('For multi-file review').waitFor()
    await shot('model-picker')
    await dialog.getByRole('button', { name: 'Start', exact: true }).click()
    await page.getByTestId('dev-new-session-refused').getByText('The selected model is unavailable.', { exact: false }).waitFor()
    await dialog.locator('#dev-new-session-agent').selectOption('codex')
    await dialog.getByRole('button', { name: 'Start', exact: true }).click()
    await at(page, `/dev/${STUDIO}/${STARTED}`)
    const [firstChoice, nextChoice] = (await sent(page)).bodies
    assert.deepEqual([firstChoice.agent, firstChoice.model, firstChoice.effort], ['claude', 'claude-review', 'high'])
    assert.deepEqual([nextChoice.agent, nextChoice.model, nextChoice.effort], ['codex', undefined, undefined])
    assert.notEqual(firstChoice.id, nextChoice.id)

    // Waiting on the owner's approval in the assistant's conversation.
    await open(page, 'start=ready&outcome=approval')
    dialog = await fillForm(page)
    await dialog.getByRole('button', { name: 'Start', exact: true }).click()
    await page.getByTestId('dev-new-session-approval').waitFor({ timeout: 30_000 })
    await shot('approval')
    await dialog.getByRole('button', { name: 'Open the conversation', exact: true }).click()
    await at(page, `/channels/${CHANNEL}`)

    // Refused by the computer: said in words, and the form can be sent again.
    await open(page, 'start=ready&outcome=refused')
    dialog = await fillForm(page)
    await dialog.getByRole('button', { name: 'Start', exact: true }).click()
    await page.getByTestId('dev-new-session-refused').getByText('That subfolder doesn’t exist inside web.')
      .waitFor({ timeout: 30_000 })
    await dialog.locator('#dev-new-session-root').selectOption('nessie')
    await page.getByTestId('dev-new-session-refused').getByText('That subfolder doesn’t exist inside web.').waitFor()
    await dialog.getByRole('button', { name: 'Start', exact: true }).waitFor()
    await shot('refused')

    await open(page, 'start=ready&outcome=folder-unreachable')
    dialog = await fillForm(page, { path: 'apps/unavailable' })
    await dialog.getByRole('button', { name: 'Start', exact: true }).click()
    await dialog.getByRole('alert').getByText('This computer couldn’t open web/apps/unavailable.', { exact: false }).waitFor()
    await dialog.locator('#dev-new-session-path').fill('apps/admin')
    await dialog.getByRole('button', { name: 'Start', exact: true }).click()
    await at(page, `/dev/${STUDIO}/${STARTED}`)
    const [unreachable, corrected] = (await sent(page)).bodies
    assert.notEqual(unreachable.id, corrected.id, 'a corrected folder is a new start')
    assert.equal(corrected.path, 'apps/admin')
    assert.equal(corrected.prompt, unreachable.prompt)

    // The assistant is busy: nothing started, and why.
    await open(page, 'start=ready&outcome=busy')
    dialog = await fillForm(page)
    await dialog.getByRole('button', { name: 'Start', exact: true }).click()
    await page.getByText('Your Personal Assistant is busy in its conversation.', { exact: false }).waitFor()

    // A computer that cannot take one says why instead of offering a dead button.
    await open(page, 'start=computer_offline')
    await page.getByTestId('dev-new-session-unavailable')
      .getByText('New coding sessions need this computer to be online.').waitFor()
    assert.equal(await page.getByRole('button', { name: 'New session', exact: true }).count(), 0)
    await shot('offline')

    // A lost answer is retried under the same id, so it can never start twice.
    await open(page, 'start=ready&conversation=managed&working=1')
    await page.evaluate(() => {
      const original = window.fetch.bind(window)
      let lost = false
      window.fetch = async (input, init) => {
        const response = await original(input, init)
        if (!lost && String(input).endsWith('/coding-sessions/starts') && init?.method === 'POST') {
          lost = true
          throw new TypeError('Fixture lost the response after dispatch')
        }
        return response
      }
    })
    dialog = await fillForm(page)
    await dialog.getByRole('button', { name: 'Start', exact: true }).click()
    await dialog.getByText('Nessie hasn’t confirmed the start.', { exact: false }).waitFor()
    for (const field of ['root', 'path', 'prompt']) {
      assert.ok(await dialog.locator(`#dev-new-session-${field}`).isDisabled(), `${field} stays fixed for a retry`)
    }
    await dialog.getByRole('button', { name: 'Try again', exact: true }).click()
    await at(page, `/dev/${STUDIO}/${STARTED}`)
    const attempts = (await sent(page)).bodies
    assert.equal(attempts.length, 2)
    assert.deepEqual(attempts[0], attempts[1], 'the retry repeats the exact same request, including its id')

    assert.deepEqual(errors, [])
    await context.close()
  }
}
