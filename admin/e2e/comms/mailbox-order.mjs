import { join } from 'node:path'

const assert = (value, message) => { if (!value) throw new Error(message) }

/** Real menu gestures and browser storage, with deliberately shuffled HTTP reads. */
export const verifyMailboxOrder = async ({ context, page, menu, shots, width }) => {
  const baseline = await page.evaluate(async () => ({
    accounts: (await (await fetch('/api/v1/comms/mail/accounts')).json()).data,
    me: (await (await fetch('/api/auth/me')).json()).data,
  }))
  let accounts = [...baseline.accounts].reverse()
  let me = baseline.me
  await context.route('**/api/v1/comms/mail/accounts', (route) => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({ data: accounts }),
  }))
  await context.route('**/api/auth/me', (route) => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({ data: me }),
  }))
  const group = menu.locator('#sidebar-menu-clients-inbox-accounts-children')
  const list = () => group.locator('[data-sidebar-reorder-id] [data-menu-item="row"]').evaluateAll((rows) => rows.map((row) => row.querySelector('[data-menu-part="label"] > :first-child').textContent))
  const expectOrder = async (expected) => {
    await group.getByRole('button', { name: 'Move Alex work', exact: true }).waitFor()
    await page.waitForFunction((expected) => {
      const rows = document.querySelectorAll('#sidebar-menu-clients-inbox-accounts-children [data-sidebar-reorder-id] [data-menu-item="row"]')
      return JSON.stringify([...rows].map((row) => row.querySelector('[data-menu-part="label"] > :first-child').textContent)) === JSON.stringify(expected)
    }, expected)
    assert(JSON.stringify(await list()) === JSON.stringify(expected), 'Wrong mailbox order')
    assert(await group.locator('[data-menu-part="drag-handle"]').count() === expected.length,
      'Every mailbox must be movable')
  }
  const originalUrl = page.url()
  const pickUp = async (handle) => {
    await handle.focus()
    await page.keyboard.press('Space')
    await group.locator('[data-dragging="true"]').waitFor()
    // Keyboard coordinates read the measured rows after the pickup render.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  }
  const moveKey = async (key, label, position) => {
    await page.keyboard.press(key)
    // Drop only once the drag controller has accepted and announced the target.
    await page.getByRole('status').filter({ hasText: `${label}, position ${position} of 3.` }).waitFor()
  }
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expectOrder(['Alex work', 'Finance inbox', 'Operations inbox'])
  const source = group.getByRole('button', { name: 'Move Operations inbox', exact: true })
  const target = group.getByRole('button', { name: 'Move Alex work', exact: true })
  await source.scrollIntoViewIfNeeded()
  await target.scrollIntoViewIfNeeded()
  const from = await source.boundingBox()
  const to = await target.boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 })
  await page.mouse.up()
  await expectOrder(['Operations inbox', 'Alex work', 'Finance inbox'])
  assert(page.url() === originalUrl, 'Dragging a mailbox navigated to it')
  await page.screenshot({ path: join(shots, `clients-mailbox-reordered-${width}.png`), fullPage: true })
  accounts.reverse()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expectOrder(['Operations inbox', 'Alex work', 'Finance inbox'])
  await pickUp(source)
  await moveKey('ArrowDown', 'Operations inbox', 2)
  await page.keyboard.press('Space')
  await expectOrder(['Alex work', 'Operations inbox', 'Finance inbox'])
  await pickUp(group.getByRole('button', { name: 'Move Finance inbox', exact: true }))
  await moveKey('ArrowUp', 'Finance inbox', 2)
  await page.keyboard.press('Escape')
  await expectOrder(['Alex work', 'Operations inbox', 'Finance inbox'])
  if (width === 390) {
    const finance = group.getByRole('button', { name: 'Move Finance inbox', exact: true })
    await finance.scrollIntoViewIfNeeded()
    await source.scrollIntoViewIfNeeded()
    const a = await finance.boundingBox()
    const b = await source.boundingBox()
    assert(a.width >= 44 && a.height >= 44, 'Phone drag grip is smaller than a touch target')
    const cdp = await context.newCDPSession(page)
    const x = a.x + a.width / 2
    const y = a.y + a.height / 2
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let step = 1; step <= 12; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
        x, y: y + (b.y + b.height / 2 - y) * step / 12,
      }] })
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
    await expectOrder(['Alex work', 'Finance inbox', 'Operations inbox'])
    await pickUp(finance)
    await moveKey('ArrowDown', 'Finance inbox', 3)
    await page.keyboard.press('Space')
    await expectOrder(['Alex work', 'Operations inbox', 'Finance inbox'])
  }
  // The same admitted ids in another team must not reuse this team's preference.
  me = { ...baseline.me, context: { ...baseline.me.context, teamId: '44444444-4444-4444-8444-444444444445' } }
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expectOrder(['Alex work', 'Finance inbox', 'Operations inbox'])
  me = baseline.me
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expectOrder(['Alex work', 'Operations inbox', 'Finance inbox'])
  const fresh = { ...baseline.accounts[1], address: 'hello@alpha.test', id: 'new-mailbox', label: 'New mailbox' }
  accounts = [fresh, ...baseline.accounts]
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expectOrder(['Alex work', 'Operations inbox', 'Finance inbox', 'New mailbox'])
  accounts = accounts.filter((account) => account.id !== 'mailbox-1')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expectOrder(['Alex work', 'Finance inbox', 'New mailbox'])
  const preferences = await page.evaluate(() => Object.entries(localStorage)
    .filter(([key]) => key.endsWith(':clients.mailbox-order')))
  assert(preferences.length === 1 && !preferences[0][1].includes('@'), 'Preference copied mailbox profiles or crossed teams')
  // Return the shared journey to its original account set and a fresh preference.
  accounts = baseline.accounts
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.endsWith(':clients.mailbox-order')) localStorage.removeItem(key)
    }
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expectOrder(['Alex work', 'Finance inbox', 'Operations inbox'])
}
