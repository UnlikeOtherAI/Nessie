import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

const frames = (page) => page.evaluate(async () => {
  for (let index = 0; index < 16; index++) await new Promise(requestAnimationFrame)
})
const scroll = (page, fraction) => page.locator('[data-virtual-transcript]').evaluate((node, value) => {
  let parent = node.parentElement
  while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
  parent.scrollTop = (parent.scrollHeight - parent.clientHeight) * value
}, fraction)
const anchor = (page) => page.locator('[data-virtual-transcript]').evaluate((node) => {
  let parent = node.parentElement
  while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
  const top = parent.getBoundingClientRect().top
  const row = [...node.children].find((entry) => entry.getBoundingClientRect().bottom > top)
  return { key: row.dataset.transcriptKey, offset: row.getBoundingClientRect().top - top }
})
const assertAnchor = async (page, previous) => {
  const offset = await page.locator('[data-virtual-transcript]').evaluate((node, key) => {
    let parent = node.parentElement
    while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
    const row = [...node.children].find((entry) => entry.dataset.transcriptKey === key)
    return row?.getBoundingClientRect().top - parent.getBoundingClientRect().top
  }, previous.key)
  assert.ok(Math.abs(offset - previous.offset) < 4, `reading anchor moved ${offset - previous.offset}px`)
}
const assertEnd = async (page) => assert.ok(await page.locator('[data-virtual-transcript]').evaluate((node) => {
  let parent = node.parentElement
  while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
  return parent.scrollHeight - parent.scrollTop - parent.clientHeight <= 2
}), 'latest remains pinned')
const open = async (browser, width, query) => {
  const page = await browser.newPage({ viewport: { width, height: 844 } })
  await page.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
  await page.goto(`${ADMIN_URL}/e2e/chat-virtualization/${query}`, { waitUntil: 'domcontentloaded', timeout: 180_000 })
  await page.locator('[data-virtual-transcript] > [data-transcript-index]').first().waitFor({ timeout: 180_000 })
  await frames(page)
  return page
}
export const runThresholds = async (browser) => {
  for (const width of [1280, 390]) {
    const formPage = await open(browser, width, 'adapters.html?mode=form&count=40')
    const input = formPage.getByTestId('app-setup-own-app').locator('input').nth(1)
    await input.fill('fixture-only')
    const original = await input.elementHandle()
    await formPage.evaluate(() => window.__adapterFixture.append()); await frames(formPage)
    assert.equal(await input.evaluate((node, old) => node === old && document.activeElement === node, original), true)
    assert.equal(await input.inputValue(), 'fixture-only')
    await assertEnd(formPage)
    await formPage.evaluate(() => window.__adapterFixture.trim(40)); await frames(formPage)
    assert.equal(await input.evaluate((node, old) =>
      node === old && document.activeElement === node, original), true)
    await assertEnd(formPage)
    await input.blur(); await scroll(formPage, 0); await frames(formPage)
    const view = await anchor(formPage)
    await formPage.evaluate(() => window.__adapterFixture.append()); await frames(formPage)
    await assertAnchor(formPage, view)
    assert.equal(await input.evaluate((node, old) => node === old, original), true, 'blurred dirty form survives')
    await formPage.evaluate(() => window.__adapterFixture.trim(40)); await frames(formPage)
    await assertAnchor(formPage, view)
    assert.equal(await input.inputValue(), 'fixture-only')
    await formPage.close()

    const channel = await open(browser, width, 'adapters.html?mode=channel&count=39')
    const latest = channel.locator('[data-message-id]').last()
    await latest.hover()
    await latest.getByRole('button', { name: 'Add emoji reaction', exact: true }).click()
    const picker = channel.locator('.admin-msg-emoji-menu input')
    await picker.waitFor()
    const pickerNode = await picker.elementHandle()
    await scroll(channel, 0); await frames(channel)
    const channelView = await anchor(channel)
    await channel.evaluate(() => window.__adapterFixture.append()); await frames(channel)
    await assertAnchor(channel, channelView)
    assert.equal(await picker.evaluate((node, old) =>
      node === old && document.activeElement === node, pickerNode), true)
    await channel.evaluate(() => window.__adapterFixture.trim(39)); await frames(channel)
    assert.equal(await picker.evaluate((node, old) =>
      node === old && document.activeElement === node, pickerNode), true)
    await assertAnchor(channel, channelView)
    await channel.keyboard.press('Escape'); await channel.close()

    const short = await open(browser, width, 'adapters.html?mode=channel&count=20')
    await scroll(short, 0.45); await frames(short)
    const shortView = await anchor(short)
    await short.evaluate(() => window.__adapterFixture.prepend(5)); await frames(short)
    await assertAnchor(short, shortView)
    await short.locator('[data-virtual-transcript] > [data-transcript-index]').first().evaluate((node) => {
      const growth = document.createElement('div'); growth.style.height = '180px'; node.append(growth)
    })
    await frames(short); await assertAnchor(short, shortView)
    await scroll(short, 1); await frames(short)
    await short.evaluate(() => window.__adapterFixture.stream()); await frames(short)
    await assertEnd(short)
    await short.locator('[data-virtual-transcript] > [data-transcript-index]').last().evaluate((node) => {
      const growth = document.createElement('div'); growth.style.height = '180px'; node.append(growth)
    })
    await frames(short); await assertEnd(short)
    await short.close()

    for (const mail of [false, true]) {
      const page = await open(browser, width, `index.html?count=40${mail ? '&mail' : ''}`)
      const input = page.getByRole('textbox', { name: mail ? 'Note message-100' : 'Note message-139', exact: true })
      await input.fill('Reader note')
      const node = await input.elementHandle()
      const before = await anchor(page)
      await page.evaluate(() => window.__virtualFixture.tail(true)); await frames(page)
      assert.equal(await input.evaluate((current, old) =>
        current === old && document.activeElement === current, node), true)
      assert.equal(await input.inputValue(), 'Reader note')
      if (mail) await assertAnchor(page, before)
      else await assertEnd(page)
      await page.evaluate(() => window.__virtualFixture.tail(false)); await frames(page)
      assert.equal(await input.evaluate((current, old) =>
        current === old && document.activeElement === current, node), true)
      if (mail) await assertAnchor(page, before)
      else await assertEnd(page)
      await page.close()
    }
    const tailPage = await open(browser, width, 'index.html?count=39')
    await tailPage.evaluate(() => window.__virtualFixture.tail(true)); await frames(tailPage)
    const tailInput = tailPage.getByRole('textbox', { name: 'Live reply note', exact: true })
    await tailInput.fill('Live reply note')
    const tailNode = await tailInput.elementHandle()
    await scroll(tailPage, 0); await frames(tailPage)
    await tailPage.evaluate(() => window.__virtualFixture.append()); await frames(tailPage)
    assert.equal(await tailInput.evaluate((node, original) =>
      node === original && document.activeElement === node, tailNode), true, 'focused footer survives enabling')
    await tailPage.evaluate(() => window.__virtualFixture.trim(39)); await frames(tailPage)
    assert.equal(await tailInput.evaluate((node, original) =>
      node === original && document.activeElement === node, tailNode), true, 'focused footer survives disabling')
    assert.equal(await tailInput.inputValue(), 'Live reply note')
    await tailPage.close()
    console.log(`threshold PASS ${width}px identity, focus, dirty form, portal, footer, prepend and late growth`)
  }
}
