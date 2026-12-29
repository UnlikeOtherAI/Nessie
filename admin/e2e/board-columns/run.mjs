import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { createBoardSettingsFixtures, ids, uuid } from './fixtures.mjs'
import { exerciseBoardNames } from './names.mjs'
import { exerciseBoardSharing } from './sharing.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, adminMode } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const phase = process.env.BOARD_COLUMNS_PHASE ?? 'after'
const capture = process.env.BOARD_COLUMNS_CAPTURE === '1'
const evidence = resolve(process.env.BOARD_COLUMNS_EVIDENCE ?? resolve(homedir(), '.nessie/testing/board-columns'))
await mkdir(evidence, { recursive: true })
const selectTab = async (page, label) => {
  const tab = page.getByRole('tab', { name: label, exact: true })
  const picker = page.getByRole('button', { name: 'Board settings', exact: true })
  await tab.or(picker).first().waitFor({ timeout: 300_000 })
  if (await tab.count() > 0) return tab.click()
  await picker.click()
  await page.getByRole('option', { name: label, exact: true }).click()
}
const settleDrag = (page) => page.evaluate(() => new Promise(resolveFrame => {
  requestAnimationFrame(() => requestAnimationFrame(resolveFrame))
}))
const keyboardMove = async (page, handle, finish) => {
  await handle.focus()
  await page.keyboard.press('Space')
  await page.waitForFunction(button => button.getAttribute('aria-pressed') === 'true', await handle.elementHandle())
  await settleDrag(page)
  await page.keyboard.press('ArrowDown')
  await settleDrag(page)
  await page.keyboard.press(finish)
  await settleDrag(page)
}
const drag = async (page, from, to, touch) => {
  await from.scrollIntoViewIfNeeded()
  await page.waitForFunction(button => !button.disabled, await from.elementHandle())
  const first = await from.boundingBox(), last = await to.boundingBox()
  assert.ok(first && last)
  const x = first.x + first.width / 2, y = first.y + first.height / 2
  const targetY = last.y + last.height / 2
  if (!touch) {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + 8, { steps: 2 })
    await page.mouse.move(x, targetY, { steps: 15 })
    await page.mouse.up()
    return
  }
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let step = 1; step <= 15; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove',
        touchPoints: [{ x, y: y + (targetY - y) * step / 15 }] })
      await page.waitForTimeout(16)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally { await cdp.detach() }
}
const assertColumnOrder = async (page, expected) => {
  await page.waitForFunction((values) => JSON.stringify(Array.from(
    document.querySelectorAll('input[aria-label="Column name"]'), field => field.value,
  )) === JSON.stringify(values), expected)
}
const assertTypeOrder = async (page, expected) => {
  await page.waitForFunction((values) => JSON.stringify(Array.from(
    document.querySelectorAll('ul[aria-label="Types"] > li'),
    row => row.querySelector('.admin-type-mark')?.getAttribute('aria-label'),
  )) === JSON.stringify(values), expected)
}
await assertFreshServersAvailable()
let admin, browser
try {
  admin = await startAdmin({ reuseExisting: false, configFile: resolve(import.meta.dirname, 'vite.config.ts') })
  const health = await fetch(ADMIN_URL)
  assert.equal(health.status, 200)
  assert.match(await health.text(), adminMode() === 'preview' ? /\/admin-assets\// : /@vite\/client/)
  browser = await launchBrowser()
  for (const name of ['desktop', 'phone']) {
    for (const connected of [false, true]) {
      const fixture = createBoardSettingsFixtures(connected)
      const { board, types, writes } = fixture
      const context = await openViewportContext(browser, { name, token: 'board-columns-test', route: fixture.respond })
      let page
      try {
        const opened = await context.newPage()
        page = opened.page
        const { errors } = opened
        const shot = state => capture
          ? page.screenshot({ path: resolve(evidence, `${phase}-${name}-${state}.png`),
            fullPage: true, animations: 'disabled' }) : Promise.resolve()
        await page.goto(`${ADMIN_URL}/projects/${ids.project}/boards/${board.id}/settings`, {
          waitUntil: 'domcontentloaded', timeout: 300_000,
        })
        await selectTab(page, 'Columns')
        const fields = page.getByRole('textbox', { name: 'Column name', exact: true })
        await fields.first().waitFor()
        await shot(connected ? 'connected-columns' : 'custom-columns')
        if (phase === 'after') {
          const categoryCount = await page.getByRole('combobox', { name: 'Column category', exact: true }).count()
          assert.equal(categoryCount, connected ? 5 : 0)
          assert.equal(await page.getByRole('combobox', { name: 'New column category' }).count(), connected ? 1 : 0)
          assert.equal(await page.getByRole('button', { name: 'Move up', exact: true }).count(), 0)
          assert.equal(await page.getByRole('button', { name: /Other board source/ }).count(), 0)
          const handle = value => page.getByRole('button', { name: `Reorder ${value}`, exact: true })
          await drag(page, handle('To do'), handle('Done'), name === 'phone')
          await assertColumnOrder(page, ['In progress', 'Review', 'Backlog', 'Done', 'To do'])
          await page.getByText('Saved.', { exact: true }).waitFor()
          assert.deepEqual(writes, [{ id: uuid(0), position: 4 }], 'one request per drop')
          await page.reload()
          await assertColumnOrder(page, ['In progress', 'Review', 'Backlog', 'Done', 'To do'])
          await keyboardMove(page, handle('In progress'), 'Escape')
          assert.equal(writes.length, 1, 'cancelled keyboard drag does not write')
          await keyboardMove(page, handle('In progress'), 'Space')
          await assertColumnOrder(page, ['Review', 'In progress', 'Backlog', 'Done', 'To do'])
          await page.getByText('Saved.', { exact: true }).waitFor()
          fixture.rejectNextMove()
          await drag(page, handle('Review'), handle('Done'), name === 'phone')
          await page.getByRole('alert').filter({ hasText: 'Could not reorder columns' }).waitFor()
          await assertColumnOrder(page, ['Review', 'In progress', 'Backlog', 'Done', 'To do'])
          if (!connected) await shot('column-save-error')
          await drag(page, handle('Review'), handle('Done'), name === 'phone')
          await assertColumnOrder(page, ['In progress', 'Backlog', 'Done', 'Review', 'To do'])
          await page.getByText('Saved.', { exact: true }).waitFor()
          if (connected) {
            const bindingSaved = page.waitForResponse(response => response.request().method() === 'GET'
              && response.url().endsWith('/boards'))
            await page.getByRole('button', { name: 'Jira delivery · Open', exact: true }).first().click()
            await bindingSaved
            assert.deepEqual(writes.at(-1).stateBindings, [{ sourceId: ids.source, externalStateId: 'open' }])
            await page.getByRole('combobox', { name: 'New column category' }).selectOption('review')
          }
          await page.getByRole('textbox', { name: 'New column name', exact: true }).fill('Ready for release')
          await Promise.all([
            page.waitForResponse(response => response.request().method() === 'POST'
              && response.url().endsWith('/columns')),
            page.getByRole('button', { name: 'Add column', exact: true }).click(),
          ])
          await fields.last().waitFor()
          await assertColumnOrder(page, ['In progress', 'Backlog', 'Done', 'Review', 'To do', 'Ready for release'])
          assert.equal(writes.at(-1).category, connected ? 'review' : 'todo')
          await fields.last().fill('Ready to ship')
          await Promise.all([
            page.waitForResponse(response => response.request().method() === 'PATCH'
              && response.request().postDataJSON()?.name === 'Ready to ship'),
            fields.last().blur(),
          ])
          await page.reload()
          await assertColumnOrder(page, ['In progress', 'Backlog', 'Done', 'Review', 'To do', 'Ready to ship'])
          await page.getByText('Open board', { exact: true }).first().click()
          await page.locator('[data-kanban-board-viewport]').waitFor()
          await page.waitForFunction(expected => JSON.stringify(Array.from(
            document.querySelectorAll('[data-kanban-scroll]'), element => element.getAttribute('data-kanban-scroll'),
          )) === JSON.stringify(expected), [uuid(1), uuid(3), uuid(4), uuid(2), uuid(0), uuid(6)])
          await page.goBack()
          await fields.first().waitFor()
          if (!connected) await exerciseBoardNames(page, fixture, selectTab)
        }
        if (!connected) {
          await selectTab(page, 'Types')
          await page.getByRole('button', { name: 'New type', exact: true }).waitFor()
          await assertTypeOrder(page, ['Bug', 'Feature', 'Epic'])
          if (phase === 'before') {
            await page.getByRole('button', { name: 'Bug', exact: true }).click()
            await page.getByRole('textbox', { name: 'Name of Bug', exact: true }).fill('Defect')
            await shot('edit-type')
          }
          if (phase === 'after') {
            const handle = value => page.getByRole('button', { name: `Reorder ${value}`, exact: true })
            await drag(page, handle('Bug'), handle('Epic'), name === 'phone')
            await assertTypeOrder(page, ['Feature', 'Epic', 'Bug'])
            await page.reload()
            await assertTypeOrder(page, ['Feature', 'Epic', 'Bug'])
            fixture.rejectNextMove()
            await drag(page, handle('Bug'), handle('Feature'), name === 'phone')
            await page.getByRole('alert').filter({ hasText: 'Could not move the type' }).waitFor()
            await assertTypeOrder(page, ['Feature', 'Epic', 'Bug'])
            await drag(page, handle('Bug'), handle('Feature'), name === 'phone')
            await assertTypeOrder(page, ['Bug', 'Feature', 'Epic'])
            await page.getByText('Saved.', { exact: true }).waitFor()
            await page.getByRole('button', { name: 'Edit Bug', exact: true }).click()
            const field = page.getByRole('textbox', { name: 'Name of Bug', exact: true })
            await field.fill('Defect')
            await shot('edit-type')
            await page.getByRole('button', { name: 'Cancel', exact: true }).click()
            assert.equal(types.find(item => item.id === uuid(10)).name, 'Bug')
            await page.getByRole('button', { name: 'Edit Bug', exact: true }).click()
            await field.fill('Defect')
            fixture.rejectNextRename()
            await page.getByRole('button', { name: 'Save', exact: true }).click()
            await page.getByRole('alert').filter({ hasText: 'Could not rename the type' }).waitFor()
            assert.equal(await field.inputValue(), 'Defect', 'failed save keeps the draft')
            await page.getByRole('button', { name: 'Save', exact: true }).click()
            await page.getByRole('button', { name: 'Edit Defect', exact: true }).waitFor()
            await page.reload()
            await assertTypeOrder(page, ['Defect', 'Feature', 'Epic'])
            assert.equal(types.find(item => item.id === uuid(10)).role, 'standard')
          }
        }
        if (!connected && phase === 'after') {
          await selectTab(page, 'Sharing')
          await exerciseBoardSharing(page)
        }
        assert.deepEqual(errors, [])
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      } catch (error) {
        if (page) {
          const failure = resolve(evidence, `${phase}-${name}-${connected ? 'connected' : 'custom'}-failure`)
          await writeFile(`${failure}.html`, await page.content())
          await writeFile(`${failure}.json`, JSON.stringify({ writes, columns: board.columns, types }, null, 2))
        }
        throw error
      } finally { await context.close() }
    }
  }
} catch (error) {
  if (admin) console.error(admin.output().slice(-8_000))
  throw error
} finally {
  await browser?.close()
  if (admin) await stopProcess(admin)
}
console.log(`board settings ${phase}: desktop and touch phone passed; screenshots: ${evidence}`)
