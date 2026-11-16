import assert from 'node:assert/strict'

import { openAt, openContext, shoot } from './helpers.mjs'

/**
 * What a settled English screenshot cannot show: that German and Czech — the
 * longest and the most inflected of the seven — still fit a 390 px screen,
 * that every action is 44 px under a finger, and that Tab walks a card, the
 * publish panes and a dialog in the order they are read.
 */

const AGENT = 'd0000000-0000-4000-8000-000000000001'
const SUBMISSION = '/admin/advanced/agent-store-review/f0000000-0000-4000-8000-000000000001'
const item = (index) => `c0000000-0000-4000-8000-${String(index).padStart(12, '0')}`
const PHONE = { hasTouch: true, height: 844, name: 'phone', width: 390 }

/** Each screen of the feature, with the element that says it has settled. */
const SCREENS = [
  ['store', '/admin/agent-store', {}, 'agent-store-shelf-support'],
  ['yours', '/admin/agent-store?view=yours', {}, 'agent-store-mine-row-refund-desk'],
  ['listing', '/admin/agent-store/refund-desk', {}, 'listing-comes-instructions'],
  ['listing-inside', '/admin/agent-store/refund-desk?tab=inside', {}, 'listing-inside'],
  ['listing-checks', '/admin/agent-store/refund-desk?tab=checks', { listingAudience: 'team' }, 'listing-checks'],
  ['listing-manage', '/admin/agent-store/refund-desk?tab=manage', { manage: 'changes' }, 'listing-manage'],
  ['publish-choose', `/admin/agents/${AGENT}/publish`, { publish: 'fresh-v4', role: 'owner' }, 'publish-step-choose'],
  ['publish-review', `/admin/agents/${AGENT}/publish?item=${item(3)}`, { publish: 'draft' }, 'publish-item-panel'],
  ['publish-returned', `/admin/agents/${AGENT}/publish`, { publish: 'returned', role: 'owner' }, 'publish-review-note'],
  ['publish-waiting', `/admin/agents/${AGENT}/publish`, { publish: 'waiting', role: 'owner' }, 'publish-waiting'],
  ['review-queue', '/admin/advanced/agent-store-review', { superAdmin: '1' }, 'review-queue-waiting'],
  ['review-submission', `${SUBMISSION}?tab=inside`, { superAdmin: '1' }, 'review-decision-bar'],
  ['agent-section', '/fixture/agent-section', { origin: 'pending' }, 'agent-store-origin'],
]

/** Everything on the page that does not fit: a sideways scroll, a control off the edge, a clipped label. */
const misfits = (page) => page.evaluate(() => {
  const width = window.innerWidth
  const problems = []
  if (document.documentElement.scrollWidth > width + 1) {
    problems.push(`the page scrolls sideways (${String(document.documentElement.scrollWidth)} px)`)
  }
  const nameOf = (node) =>
    node.getAttribute('data-testid') ?? node.getAttribute('aria-label') ?? node.textContent?.trim().slice(0, 40) ?? ''
  const insideScroller = (node) => {
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const overflow = getComputedStyle(parent).overflowX
      if ((overflow === 'auto' || overflow === 'scroll') && parent.scrollWidth > parent.clientWidth) return true
    }
    return false
  }
  const controls = document.querySelectorAll('button, a[href], select, [role="tab"], [role="radio"], [role="switch"]')
  for (const control of controls) {
    const box = control.getBoundingClientRect()
    const style = getComputedStyle(control)
    if (box.width === 0 || box.height === 0 || style.visibility === 'hidden') continue
    // A strip that scrolls sideways by design holds controls past the edge.
    if (!insideScroller(control) && (box.right > width + 1 || box.left < -1)) {
      const span = `${String(Math.round(box.left))}–${String(Math.round(box.right))}`
      problems.push(`"${nameOf(control)}" leaves the screen (${span})`)
    }
    // A label cut short on purpose says so with an ellipsis; anything else is a clipped control.
    const truncates = style.textOverflow === 'ellipsis'
      || [...control.querySelectorAll('*')].some((child) => getComputedStyle(child).textOverflow === 'ellipsis')
    if (control.tagName !== 'SELECT' && !truncates && control.scrollWidth > control.clientWidth + 1) {
      const room = `${String(control.scrollWidth)} in ${String(control.clientWidth)}`
      problems.push(`"${nameOf(control)}" is clipped (${room})`)
    }
  }
  return problems
})

/** The feature's own actions that a finger could not hit: anything under 44 px. */
const smallTargets = (page) => page.evaluate(() => {
  const selectors = [
    '.admin-button',
    '[data-testid="publish-item-select"]',
    '[data-testid="listing-item-toggle"]',
    '[data-testid^="publish-group-"][data-testid*="-row-"] label',
    '[data-testid$="-all"]',
    '[data-testid="publish-item-panel"] [role="radio"]',
  ]
  const small = []
  for (const node of document.querySelectorAll(selectors.join(', '))) {
    // A tick's target is the label around its box.
    const target = node.matches('input') ? node.parentElement ?? node : node
    const box = target.getBoundingClientRect()
    if (box.width === 0 || box.height === 0) continue
    if (box.height < 43.5 || box.width < 43.5) {
      const name = node.getAttribute('data-testid') ?? node.textContent?.trim().slice(0, 40) ?? node.tagName
      small.push(`${name}: ${String(Math.round(box.width))}×${String(Math.round(box.height))}`)
    }
  }
  return small
})

/** The store's own name in each language: one sentence that proves the catalogue is the translated one. */
const STORE_TITLE = { cs: 'Agenti k najmutí', de: 'Agenten zum Einstellen' }

const fitIn = async (browser, locale, language) => {
  const context = await openContext(browser, PHONE, locale)
  // Every screen is measured before anything fails, so one run names all that does not fit.
  const found = []
  const measure = async (page, name) => {
    for (const problem of await misfits(page)) found.push(`${name}: ${problem}`)
    for (const target of await smallTargets(page)) found.push(`${name}: under 44 px — ${target}`)
  }
  for (const [name, at, mood, ready] of SCREENS) {
    const page = await openAt(context, at, mood)
    await page.getByTestId(ready).first().waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.lang), language, `${name} is in ${language}`)
    // The store's name is the Agents home tab it sits on, not a heading.
    if (name === 'store') {
      await page.getByText(STORE_TITLE[language], { exact: true }).filter({ visible: true }).first().waitFor()
    }
    if (name === 'publish-choose') {
      // Every fold open: the longest this screen gets.
      for (const group of ['documents', 'learned', 'checklists', 'schedules']) {
        await page.getByTestId(`publish-group-${group}-fold`).click()
      }
    }
    await page.waitForLoadState('networkidle')
    await measure(page, name)
    await shoot(page, { name: `${language}-phone` }, name)
    await page.close()
  }

  // The add dialog and the review's note dialog are screens of their own on a phone.
  const store = await openAt(context, '/admin/agent-store')
  await store.getByTestId('agent-listing-card-refund-desk').getByTestId('agent-listing-card-action').click()
  await store.getByTestId('install-listing-form').waitFor()
  await measure(store, 'add dialog')
  await shoot(store, { name: `${language}-phone` }, 'install-dialog')
  await store.close()
  const review = await openAt(context, SUBMISSION, { superAdmin: '1' })
  await review.getByTestId('review-ask-changes').click()
  await review.getByTestId('review-note-form').waitFor()
  await measure(review, 'review note')
  await review.close()
  await context.close()
  // The same control misfitting many times is one line.
  assert.deepEqual([...new Set(found)], [], `every screen fits 390 px with 44 px actions in ${language}`)
}

/** The test id of the focused element, or of its nearest ancestor that has one. */
const focused = (page) => page.evaluate(() => {
  const node = document.activeElement
  return node?.getAttribute('data-testid') ?? node?.closest('[data-testid]')?.getAttribute('data-testid') ?? null
})

/** Focus a control and wait until the document says it has it. */
const expectFocus = async (page, locator) => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await locator.focus()
    if (await locator.evaluate((node) => node === document.activeElement)) return
    await page.waitForTimeout(150)
  }
  assert.fail('the control never took focus')
}

const tabOrder = async (context) => {
  // A card is one tab stop for the tile, then its own two controls.
  const store = await openAt(context, '/admin/agent-store')
  const card = store.getByTestId('agent-listing-card-refund-desk')
  // The page body is held hidden until its reads answer, and a hidden link takes no focus.
  const open = card.getByTestId('agent-listing-card-open')
  await open.waitFor({ state: 'visible' })
  await expectFocus(store, open)
  await store.keyboard.press('Tab')
  assert.equal(await focused(store), 'listing-trust-reviewed')
  await store.keyboard.press('Tab')
  assert.equal(await focused(store), 'agent-listing-card-action')
  // No control anywhere in the store jumps the queue.
  assert.equal(await store.locator('[tabindex]:not([tabindex="0"]):not([tabindex="-1"])').count(), 0)

  // The add dialog takes focus, keeps it, and gives it back.
  await store.keyboard.press('Enter')
  const dialog = store.getByRole('dialog')
  await dialog.getByTestId('install-listing-form').waitFor()
  assert.equal(await store.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))), true)
  for (let press = 0; press < 40; press += 1) {
    await store.keyboard.press('Tab')
    assert.equal(
      await store.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
      true,
      'Tab stays inside the dialog',
    )
  }
  await store.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await focused(store), 'agent-listing-card-action')
  await store.close()

  // Publish step 2: the list, in its order, then the open item's panel.
  const publish = await openAt(context, `/admin/agents/${AGENT}/publish`, { publish: 'draft' })
  await publish.getByTestId('publish-item-panel').waitFor()
  const rows = publish.getByTestId('publish-item-select')
  const count = await rows.count()
  await rows.first().focus()
  for (let index = 1; index < count; index += 1) {
    await publish.keyboard.press('Tab')
    assert.equal(
      await publish.evaluate(() => document.activeElement?.getAttribute('data-testid')),
      'publish-item-select',
      `Tab ${String(index)} is still in the list`,
    )
  }
  await publish.keyboard.press('Tab')
  assert.equal(
    await publish.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="publish-item-panel"]'))),
    true,
    'after the last row comes the panel',
  )
  assert.equal(await publish.locator('[tabindex]:not([tabindex="0"]):not([tabindex="-1"])').count(), 0)
  await publish.close()
}

export const fitSteps = async (context, viewport, browser) => {
  if (viewport.name === 'desktop') {
    await tabOrder(context)
    return
  }
  await fitIn(browser, 'de-DE', 'de')
  await fitIn(browser, 'cs-CZ', 'cs')
}
