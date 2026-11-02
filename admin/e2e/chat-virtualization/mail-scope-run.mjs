import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const frames = (page) => page.evaluate(async () => {
  for (let index = 0; index < 16; index++) await new Promise(requestAnimationFrame)
})
const position = (page, key) => page.locator('[data-virtual-transcript]').evaluate((node, selected) => {
  let owner = node.parentElement
  while (owner && !/(auto|scroll)/.test(getComputedStyle(owner).overflowY)) owner = owner.parentElement
  const top = owner.getBoundingClientRect().top
  const row = [...node.children].find((entry) => selected ? entry.dataset.transcriptKey === selected
    : entry.getBoundingClientRect().bottom > top)
  return { key: row?.dataset.transcriptKey, offset: row ? row.getBoundingClientRect().top - top : null,
    top: owner.scrollTop, distance: owner.scrollHeight - owner.scrollTop - owner.clientHeight }
}, key)
const checkAnchor = async (page, before) => {
  const after = await position(page, before.key)
  assert.ok(after.offset !== null && Math.abs(after.offset - before.offset) < 4,
    `transcript keeps its keyed reading anchor: ${JSON.stringify({ before, after })}`)
}
const open = async (browser, width, path) => {
  const page = await browser.newPage({ viewport: { width, height: 844 } })
  page.setDefaultTimeout(30_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
  await page.goto(`${ADMIN_URL}/e2e/chat-virtualization/${path}`, { waitUntil: 'domcontentloaded', timeout: 180_000 })
  await page.locator('[data-transcript-index]').first().waitFor({ timeout: 180_000 })
  await frames(page)
  return { page, errors }
}
export const runTopPrepend = async (browser, width, earlier = false, collapsed = false) => {
  const { page, errors } = await open(browser, width, 'adapters.html?mode=channel')
  await page.locator('[data-virtual-transcript]').evaluate((node) => {
    let owner = node.parentElement
    while (owner && !/(auto|scroll)/.test(getComputedStyle(owner).overflowY)) owner = owner.parentElement
    owner.scrollTop = 0
  }); await frames(page)
  const key = '10000000-0000-4000-8000-000000000100'
  const before = await position(page, key)
  const date = await page.evaluate(() => window.__adapterFixture.leadingDate())
  const dateControl = page.locator(`[data-feed-date-key="date:${date}"]`)
  if (collapsed) {
    await dateControl.focus()
    await dateControl.locator('svg').click(); await frames(page)
  }
  if (earlier) await dateControl.focus()
  await page.evaluate((oldDay) => oldDay ? window.__adapterFixture.prependEarlier()
    : window.__adapterFixture.prepend(5), earlier); await frames(page)
  if (!earlier) assert.equal(await page.evaluate(() => window.__adapterFixture.leadingDate()), date)
  if (!collapsed) await checkAnchor(page, before)
  if (earlier) assert.equal(await dateControl.evaluate((node) => document.activeElement === node), true,
    'date control keeps semantic focus when its day moves from prefix into history')
  if (!collapsed) { await dateControl.click(); await frames(page) }
  assert.equal(await dateControl.getAttribute('aria-expanded'), 'false')
  assert.equal(await page.locator(`[data-transcript-key="${key}"]`).count(), 0, 'collapse still hides that day')
  await dateControl.click(); await frames(page)
  assert.equal(await dateControl.getAttribute('aria-expanded'), 'true')
  await page.evaluate((id) => window.__adapterFixture.jump(id), key); await frames(page)
  assert.ok(await page.locator(`[data-transcript-key="${key}"]`).count() > 0)
  assert.deepEqual(errors, [])
  await page.close()
  console.log(`channel top prepend PASS ${width}px ${earlier ? 'earlier' : 'same'} date${collapsed ? ' initially collapsed' : ''}: anchor, focus/collapse`)
}
export const runDateScope = async (browser, width) => {
  const { page, errors } = await open(browser, width, 'adapters.html?mode=channel&count=5')
  const dateControl = page.locator('[data-feed-date-key]').first()
  await dateControl.focus()
  await page.evaluate(() => window.__adapterFixture.scope('second')); await frames(page)
  await dateControl.evaluate((node) => node.blur())
  await page.evaluate(() => window.__adapterFixture.scope('first')); await frames(page)
  assert.equal(await page.evaluate(() => document.activeElement === document.body), true,
    'returning to a previous conversation cannot revive a stale date focus key')
  assert.deepEqual(errors, [])
  await page.close()
  console.log(`date scope PASS ${width}px A to B to A does not restore stale focus`)
}
export const runMailScopes = async (browser, directory) => {
  for (const width of [1280, 390]) {
    for (const mode of ['mail', 'connected']) {
      console.log(`mail scope opening ${width}px ${mode}`)
      const { page, errors } = await open(browser, width, `adapters.html?mode=${mode}`)
      assert.equal((await position(page)).top, 0, 'mail arrives at the first message')
      const id = '10000000-0000-4000-8000-000000000100'
      const row = page.locator(`[data-transcript-key="${id}"]`)
      const jump = async () => {
        await row.waitFor(); await frames(page)
      }
      await jump()
      await row.getByRole('button', { name: 'Load images', exact: true }).click()
      await frames(page)
      const originalFrame = await row.locator('iframe').elementHandle()
      const before = await position(page)
      await page.evaluate(() => window.__adapterFixture.prepend(5)); await frames(page)
      await checkAnchor(page, before)
      assert.equal(await row.locator('iframe').evaluate((node, old) => node === old, originalFrame), true)
      assert.equal(await row.getByRole('button', { name: 'Load images', exact: true }).count(), 0,
        'prepended history preserves the per-message remote image choice')
      await page.evaluate(() => window.__adapterFixture.dropFirst()); await frames(page)
      await checkAnchor(page, before)
      assert.equal(await row.locator('iframe').evaluate((node, old) => node === old, originalFrame), true)
      await page.evaluate(() => window.__adapterFixture.append()); await frames(page)
      await checkAnchor(page, before)
      await page.locator('[data-virtual-transcript]').evaluate((node) => {
        let owner = node.parentElement
        while (owner && !/(auto|scroll)/.test(getComputedStyle(owner).overflowY)) owner = owner.parentElement
        owner.scrollTop = 0
      }); await frames(page)
      await page.evaluate(() => window.__adapterFixture.long('10000000-0000-4000-8000-000000000002'))
      await frames(page)
      assert.equal((await position(page)).top, 0, 'reading a prepended row releases the old prepend anchor')
      await page.screenshot({ path: resolve(directory, `${width}-${mode}-scope.png`) })
      await page.evaluate(() => window.__adapterFixture.account()); await frames(page)
      assert.equal(await originalFrame.evaluate((node) => node.isConnected), false, 'account owner change resets rows')
      assert.equal((await position(page)).top, 0)
      await jump()
      await row.getByRole('button', { name: 'Load images', exact: true }).click(); await frames(page)
      const accountFrame = await row.locator('iframe').elementHandle()
      await page.evaluate(() => window.__adapterFixture.reset()); await frames(page)
      assert.equal(await accountFrame.evaluate((node) => node.isConnected), false, 'true conversation change resets rows')
      assert.equal((await position(page)).top, 0)
      await jump()
      assert.equal(await row.getByRole('button', { name: 'Load images', exact: true }).count(), 1)
      assert.deepEqual(errors, [])
      await page.close()
      console.log(`mail scope PASS ${width}px ${mode}: prepend, delete, reader choice, account and conversation reset`)
    }
    await runTopPrepend(browser, width)
    await runTopPrepend(browser, width, true)
    await runTopPrepend(browser, width, true, true)
    await runDateScope(browser, width)
    const channel = await open(browser, width, 'adapters.html?mode=channel')
    const leadingDate = await channel.page.evaluate(() => window.__adapterFixture.leadingDate())
    await channel.page.evaluate(() => window.__adapterFixture.jump('10000000-0000-4000-8000-000000000150'))
    await frames(channel.page)
    const channelAnchor = await position(channel.page)
    await channel.page.evaluate(() => window.__adapterFixture.prepend(5)); await frames(channel.page)
    assert.equal(await channel.page.evaluate(() => window.__adapterFixture.leadingDate()), leadingDate,
      'same-date history keeps its leading separator key')
    await checkAnchor(channel.page, channelAnchor)
    await channel.page.evaluate(() => window.__adapterFixture.append()); await frames(channel.page)
    await checkAnchor(channel.page, channelAnchor)
    assert.deepEqual(channel.errors, [])
    await channel.page.close()
    console.log(`channel prepend PASS ${width}px fixed leading date key and surviving visible message`)
    const { page, errors } = await open(browser, width, 'index.html?mail')
    await page.evaluate(() => window.__virtualFixture.jump('message-150')); await frames(page)
    const before = await position(page)
    await page.evaluate(() => window.__virtualFixture.prepend()); await frames(page)
    await checkAnchor(page, before)
    await page.evaluate(() => window.__virtualFixture.append()); await frames(page)
    await checkAnchor(page, before)
    await page.evaluate(() => window.__virtualFixture.end()); await frames(page)
    await page.evaluate(() => window.__virtualFixture.append()); await frames(page)
    assert.ok((await position(page)).distance > 40, 'mail does not follow appended content even from the bottom')
    assert.deepEqual(errors, [])
    await page.close()
    console.log(`mail policy PASS ${width}px generic follow=false prepend and append`)
  }
}
