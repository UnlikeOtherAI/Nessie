import { runQuestionDeliveryChecks } from './question-delivery-run.mjs'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { runHandoffChecks } from './handoff-run.mjs'
import { runConnectChecks } from './connect-run.mjs'
import { runPermissionReviewChecks } from './permission-review-run.mjs'

/**
 * The finance agent's chat surfaces (docs/plans/2026-10-05-finance-agent/ui.md).
 *
 * A pure fixture suite: the real card renderer over a stubbed client, so it
 * needs the admin server only. It pins what a screenshot cannot — the body a
 * card posts — beside what it draws:
 *
 * - a choice whose card has no other field is answered by one press, through
 *   the card's submitting action, whose own button is not drawn;
 * - a person's own words travel in `ownAnswers`, never as an option's value;
 * - a multiple choice posts its option values in the card's order;
 * - a single choice in a form is a radio group, and its own answer and its
 *   options exclude each other;
 * - a settled card is a record: what was answered, or that it was answered in
 *   chat;
 * - the to-do card shows each step with its count, and folds the steps nobody
 *   has reached.
 */

const PAGE = `${ADMIN_URL}/e2e/finance-cards/index.html`
const screenshots = resolve(process.env.NESSIE_FINANCE_ARTIFACTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots'), 'finance-cards')
const written = []

const lastPost = (page) => page.evaluate(() => window.__financePosts.at(-1) ?? null)
const postCount = (page) => page.evaluate(() => window.__financePosts.length)
const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim()

const shot = async (target, name) => {
  await mkdir(screenshots, { recursive: true })
  const path = resolve(screenshots, `${name}.png`)
  await target.screenshot({ path })
  written.push(path)
}

const open = async (browser, { height, locale = 'en-GB', touch = false, width }) => {
  const context = await browser.newContext({
    deviceScaleFactor: 2,
    hasTouch: touch,
    isMobile: touch,
    locale,
    viewport: { height, width },
  })
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  // A cold Vite server transforms the whole graph before the first paint.
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('quick-chips').locator('[data-testid="agent-card"]').waitFor({ timeout: 180_000 })
  return { context, errors, page }
}

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  if (process.argv.includes('--question-delivery-only')) {
    await runQuestionDeliveryChecks({ browser, shot })
  } else if (process.argv.includes('--permission-only')) {
    await runPermissionReviewChecks({ browser, shot })
  } else {
  // ── Desktop, the whole page as it arrives ────────────────────────────────
  const desktop = await open(browser, { height: 1000, width: 1280 })
  const { page } = desktop
  await shot(page.locator('#root'), 'desktop-open')

  // Chips against rows.
  const chips = page.getByTestId('quick-chips')
  const rows = page.getByTestId('quick-rows')
  assert.equal(
    await chips.locator('.agent-card-choice-options').evaluate((node) => getComputedStyle(node).flexDirection),
    'row',
    'three short options with nothing under them draw as a row of pills',
  )
  assert.equal(
    await rows.locator('.agent-card-choice-options').evaluate((node) => getComputedStyle(node).flexDirection),
    'column',
    'options with a description draw as rows',
  )
  assert.deepEqual(
    await chips.locator('.agent-card-choice-key').allInnerTexts(),
    ['A', 'B', 'C'],
    'options are lettered by position',
  )
  assert.equal(await text(chips.locator('.agent-card-choice-hint')), 'Choose one')

  // A quick answer: the submitting action's own button is not drawn, the
  // other action is, and one press on an option answers the card.
  assert.equal(await chips.getByTestId('agent-card-action-answer').count(), 0)
  await chips.getByTestId('agent-card-action-skip').waitFor()
  assert.equal(await chips.getByRole('radio').count(), 0, 'a quick answer\'s options are buttons, not radios')
  await chips.getByRole('button', { name: /Personal/ }).click()
  await chips.locator('.agent-card-choice-answer').waitFor()
  const quick = await lastPost(page)
  assert.equal(quick.body.actionKey, 'answer')
  assert.deepEqual(quick.body.values, { treatment: 'personal' })
  assert.equal(quick.body.ownAnswers, undefined, 'no own answer travels with an option press')
  assert.equal(
    await text(chips.locator('.agent-card-choice-answer')),
    'How should I treat purchases from Screwfix? Personal',
    'a settled choice reads the question and the chosen label',
  )
  assert.equal(await chips.locator('.agent-card-choice-option').count(), 0, 'a settled card is a record, not a form')

  // A person's own words answer a quick card from the field, by Enter, and
  // travel apart from the values.
  const own = rows.getByTestId('agent-card-choice-other-account')
  const send = rows.getByTestId('agent-card-choice-send-account')
  assert.equal(await send.isDisabled(), true, 'nothing to send until something is typed')
  await own.fill('Use 720 for anything over £100')
  assert.equal(await send.isEnabled(), true)
  await own.press('Enter')
  await rows.locator('.agent-card-choice-answer').waitFor()
  const typed = await lastPost(page)
  assert.deepEqual(typed.body.ownAnswers, { account: 'Use 720 for anything over £100' })
  assert.equal(typed.body.values?.account, undefined, 'typed words are never an option value')
  assert.match(await text(rows.locator('.agent-card-choice-answer')), /“Use 720 for anything over £100”$/)

  // A multiple choice is a form: options are checkboxes, the card's own
  // action sends them, and it waits for an answer.
  const multiple = page.getByTestId('form-multiple')
  assert.equal(await text(multiple.locator('.agent-card-choice-hint')), 'Choose any that apply')
  const sendMultiple = multiple.getByTestId('agent-card-action-answer')
  assert.equal(await sendMultiple.isDisabled(), true, 'a choice is answered before its card is sent')
  assert.equal(await multiple.getByRole('checkbox').count(), 4)
  const before = await postCount(page)
  await multiple.getByRole('checkbox', { name: /Printer ink/ }).click()
  await multiple.getByRole('checkbox', { name: /Makita drill/ }).click()
  assert.equal(await postCount(page), before, 'ticking an option sends nothing')
  assert.equal(await multiple.getByRole('checkbox', { name: /Makita drill/ }).getAttribute('aria-checked'), 'true')
  await multiple.getByRole('checkbox', { name: /Garden hose/ }).click()
  await multiple.getByRole('checkbox', { name: /Garden hose/ }).click()
  assert.equal(await multiple.getByRole('checkbox', { name: /Garden hose/ }).getAttribute('aria-checked'), 'false')
  await multiple.getByTestId('agent-card-choice-other-business_items').fill('the boots are half and half')
  await shot(multiple, 'desktop-multiple-chosen')
  await sendMultiple.click()
  await multiple.locator('.agent-card-choice-answer').waitFor()
  const many = await lastPost(page)
  assert.deepEqual(many.body.values, { business_items: ['drill', 'ink'] }, 'option values, in the card\'s order')
  assert.deepEqual(many.body.ownAnswers, { business_items: 'the boots are half and half' })
  assert.equal(
    await text(multiple.locator('.agent-card-choice-answer')),
    'Which of these are business expenses? Makita drill — £189.00, Printer ink — £41.50, “the boots are half and half”',
  )

  // A single choice beside another field is a radio group with one tab stop;
  // arrows move it; its own answer and its options exclude each other.
  const mixed = page.getByTestId('form-mixed')
  const radios = mixed.getByRole('radio')
  assert.equal(await radios.count(), 2)
  const sendMixed = mixed.getByTestId('agent-card-action-answer')
  assert.equal(await sendMixed.isDisabled(), true)
  assert.deepEqual(
    await radios.evaluateAll((nodes) => nodes.map((node) => node.tabIndex)),
    [0, -1],
    'one tab stop for the group',
  )
  await radios.nth(0).focus()
  await page.keyboard.press('ArrowDown')
  assert.equal(await radios.nth(1).getAttribute('aria-checked'), 'true', 'an arrow moves the selection')
  assert.equal(await radios.nth(1).evaluate((node) => node === document.activeElement), true)
  const ownMixed = mixed.getByTestId('agent-card-choice-other-vat')
  await ownMixed.fill('Claim it back')
  assert.equal(await radios.nth(1).getAttribute('aria-checked'), 'false', 'typing takes the answer from the options')
  await radios.nth(0).click()
  assert.equal(await ownMixed.inputValue(), '', 'choosing an option clears the typed answer')
  assert.equal(await sendMixed.isEnabled(), true)
  await mixed.getByLabel('Note').fill('checked with the invoice')
  await sendMixed.click()
  await mixed.locator('.agent-card-choice-answer').waitFor()
  const form = await lastPost(page)
  assert.deepEqual(form.body.values, { note: 'checked with the invoice', vat: 'none' })
  assert.equal(form.body.ownAnswers, undefined)

  // A choice the agent closed to own answers offers no field for one.
  const closed = page.getByTestId('no-own-answer')
  assert.equal(await closed.locator('.agent-card-choice-own').count(), 0)

  // A refused press keeps the form and says so beside it, in the reader's
  // own language rather than the server's sentence.
  const refused = page.getByTestId('refused')
  await refused.getByRole('button', { name: /Business/ }).click()
  await refused.getByText('Could not complete this action. Check the details and try again.').waitFor()
  assert.equal(await refused.locator('.agent-card-choice-option').count(), 3, 'the options are still there to press')
  assert.equal(await refused.getByRole('button', { name: /Business/ }).isEnabled(), true)

  // Somebody else's card: the options are shown and cannot be pressed.
  const other = page.getByTestId('not-respondent')
  assert.equal(await other.getByRole('button', { name: /Business/ }).isDisabled(), true)
  await other.getByText('Waiting for Ondrej Rafaj').waitFor()

  // Settled states as they arrive from the server.
  const pressed = page.getByTestId('answered-press')
  assert.equal(
    await text(pressed.locator('.agent-card-choice-answer')),
    'Which of these are business expenses? Makita drill — £189.00, Printer ink — £41.50, “the boots are half and half”',
  )
  const inChat = page.getByTestId('answered-chat')
  await inChat.getByText('Answered in chat', { exact: true }).waitFor()
  assert.equal(
    await text(inChat.locator('.agent-card-choice-answer')),
    'How should I treat purchases from Screwfix?',
    'answered in words: the question stands with no value under it',
  )
  assert.match(await text(inChat.locator('.agent-card-footer')), /^Ondrej Rafaj · \d{2}:\d{2}$/)
  const closedInChat = page.getByTestId('closed-chat')
  await closedInChat.getByText('Closed — answered in chat', { exact: true }).waitFor()
  assert.equal(await closedInChat.getByText('Cancelled', { exact: true }).count(), 0)
  await page.getByTestId('expired').getByText('Expired', { exact: true }).first().waitFor()

  // The to-do card: each started step with its count, the next two, and the
  // rest folded.
  const todo = page.getByTestId('todo-running')
  assert.equal(await todo.locator('.todo-card-steps').first().locator('> li').count(), 7)
  const fold = todo.locator('details.todo-card-more')
  assert.equal(await fold.evaluate((node) => node.open), false)
  assert.equal(await text(fold.locator('summary')), '4 more steps')
  assert.equal(await text(todo.getByTestId('todo-progress-step-step-0').locator('.todo-card-count')), '212 found')
  assert.equal(await text(todo.getByTestId('todo-progress-step-step-1').locator('.todo-card-count')), '148 of 148')
  assert.equal(await text(todo.getByTestId('todo-progress-step-step-2').locator('.todo-card-count')), '37 of 61 · 3 failed')
  const failedColour = await todo.getByTestId('todo-progress-step-step-2').locator('.todo-card-count-failed')
    .evaluate((node) => getComputedStyle(node).color)
  const plainColour = await todo.getByTestId('todo-progress-step-step-1').locator('.todo-card-count')
    .evaluate((node) => getComputedStyle(node).color)
  assert.notEqual(failedColour, plainColour, 'a failed count is drawn in the danger colour')
  await todo.getByText('Three invoice downloads timed out; I will retry them at the end.').waitFor()
  assert.deepEqual(
    await todo.locator('.todo-card-steps').first().locator('.todo-card-mark')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label'))),
    ['Done', 'Done', 'Running', 'Failed', 'Skipped', 'Not started', 'Not started'],
    'each mark says its state in words',
  )
  await fold.locator('summary').click()
  assert.equal(await fold.locator('.todo-card-step').count(), 4)
  const done = page.getByTestId('todo-completed')
  assert.equal(await text(done.getByTestId('todo-progress-step-step-2').locator('.todo-card-count')), '1,204 of 1,206 · 2 failed')
  assert.equal(await done.locator('details.todo-card-more').count(), 0)

  await shot(page.locator('#root'), 'desktop-settled')
  await shot(todo, 'desktop-todo')
  assert.deepEqual(desktop.errors, [], 'no page error on the desktop')
  await desktop.context.close()

  // ── Phone: nothing wider than the screen, and targets a finger can hit ──
  const phone = await open(browser, { height: 844, touch: true, width: 390 })
  assert.equal(
    await phone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true,
    'no horizontal scroll at 390 px',
  )
  if (await phone.page.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
    const heights = await phone.page.locator('.agent-card-choice-option')
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height))
    assert.ok(heights.length > 0 && heights.every((height) => height >= 44), `44 px targets, got ${heights.join(', ')}`)
  }
  await shot(phone.page.locator('#root'), 'phone-open')
  assert.deepEqual(phone.errors, [])
  await phone.context.close()

  // ── Another language: the card's own words follow the reader ────────────
  const german = await open(browser, { height: 900, locale: 'de-DE', width: 1280 })
  assert.equal(await text(german.page.getByTestId('quick-chips').locator('.agent-card-choice-hint')), 'Wähle eine Option')
  assert.equal(
    await german.page.getByTestId('quick-rows').getByTestId('agent-card-choice-other-account').getAttribute('placeholder'),
    'Eigene Antwort eingeben',
  )
  assert.equal(
    await text(german.page.getByTestId('todo-running').getByTestId('todo-progress-step-step-2').locator('.todo-card-count')),
    '37 von 61 · 3 fehlgeschlagen',
  )
  await shot(german.page.getByTestId('quick-rows'), 'german-rows')
  await german.context.close()

  // ── Open computer and secure entry ────────────────────────────────────────
  await runHandoffChecks({ browser, shot })
  // ── Connecting an app that signs in with its own client ───────────────────
  await runConnectChecks({ browser, shot })

  }
  console.log(`Finance cards proofs passed: ${written.join(', ')}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
