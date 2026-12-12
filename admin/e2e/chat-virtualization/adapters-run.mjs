import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

export const runAdapters = async (browser, directory, modes = [
  'channel', 'designer', 'brief', 'clients', 'sender', 'mail', 'connected', 'voice', 'form', 'preview',
]) => {
  for (const width of [1280, 390]) {
    for (const mode of modes) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'en-GB' })
      page.setDefaultTimeout(30_000)
      const errors = []
      console.log(`adapter opening ${width}px ${mode}`)
      page.on('pageerror', (error) => errors.push(error.message))
      await page.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
      await page.goto(`${ADMIN_URL}/e2e/chat-virtualization/adapters.html?mode=${mode}`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      await page.locator(mode === 'preview' ? '[data-bounded-transcript]' : '[data-virtual-transcript]')
        .first().waitFor({ timeout: 180_000 })
      if (mode !== 'preview') await page.waitForFunction(() =>
        document.querySelector('[data-virtual-transcript] > [data-transcript-index]'))
      await page.evaluate(async () => {
        for (let index = 0; index < 12; index++) await new Promise(requestAnimationFrame)
      })
      assert.ok(await page.locator('[data-transcript-index]').count() < 60, `${mode} bounds mounted rows`)
      assert.deepEqual(errors, [], `${mode} renders without errors`)
      if (mode === 'preview') {
        assert.equal(await page.locator('[data-virtual-transcript]').count(), 0, 'fixed previews create no virtualizers')
        assert.equal(await page.locator('[data-bounded-transcript]').count(), 6, 'two feeds in each of three cards')
        assert.equal(await page.locator('[data-message-id]').count(), 12)
        const history = page.getByTestId('adapter-history')
        await history.evaluate((node) => { node.scrollTop = 300 })
        const top = await history.evaluate((node) => node.scrollTop)
        await page.evaluate(() => window.__adapterFixture.stream())
        await page.evaluate(async () => {
          for (let index = 0; index < 12; index++) await new Promise(requestAnimationFrame)
        })
        assert.equal(await history.evaluate((node) => node.scrollTop), top, 'preview updates preserve page position')
      }
      if (mode === 'mail' || mode === 'connected') {
        assert.equal(await page.locator('ol > li').count(), await page.locator('ol [data-transcript-index]').count())
        assert.equal(await page.locator('ol > div').count(), 0, 'mail has native direct list items')
        assert.ok(await page.locator('ol > li').first().getAttribute('aria-setsize') === '1000')
        assert.ok(await page.locator('ol > li article').first().evaluate((node) =>
          getComputedStyle(node).borderBottomWidth !== '0px'), 'mail retains message dividers')
        assert.equal(await page.locator('[data-virtual-transcript]').evaluate((node) => node.parentElement.scrollTop), 0)
        const edgeIndex = Number(await page.locator('ol > li').last().getAttribute('data-transcript-index'))
        const edge = page.locator(`ol > li[data-transcript-index="${edgeIndex}"]`)
        const next = edgeIndex + 1
        assert.equal(await page.locator(`ol > li[data-transcript-index="${next}"]`).count(), 0)
        await edge.frameLocator('iframe').getByRole('link', { name: 'Read details' }).focus()
        await page.keyboard.press('Tab')
        if (mode === 'connected') {
          // Reply follows the HTML frame inside the same real mail row.
          await edge.getByRole('button').last().focus()
          await page.keyboard.press('Tab')
        }
        await page.waitForFunction((index) =>
          document.activeElement?.closest('[data-transcript-index]')?.getAttribute('data-transcript-index')
            === String(index), next)
      }
      if (mode === 'channel') {
        await page.evaluate(() => window.__adapterFixture.jump('10000000-0000-4000-8000-000000000150'))
        const target = page.locator('[data-message-id="10000000-0000-4000-8000-000000000150"]')
        await target.waitFor()
        await page.waitForFunction(() => document.querySelector('.admin-msg-highlight'))
        await target.hover()
        const reaction = target.getByRole('button', { name: 'Add emoji reaction', exact: true })
        await reaction.click()
        await page.locator('.admin-msg-emoji-menu input').waitFor()
        await page.getByTestId('adapter-history').evaluate((node) => { node.scrollTop = node.scrollHeight })
        assert.ok(await page.locator('.admin-msg-emoji-menu input').count() > 0, 'portalled picker retains its row')
        await page.keyboard.press('Escape')
        await page.evaluate(() => window.__adapterFixture.pending())
        await page.getByTestId('adapter-history').evaluate((node) => { node.scrollTop = node.scrollHeight })
        await page.getByTestId('optimistic-message').waitFor()
      }
      if (mode === 'clients') {
        const latest = '10000000-0000-4000-8000-000000001099'
        await page.evaluate((id) => window.__adapterFixture.long(id), latest)
        const expand = page.getByRole('button', { name: 'Show more', exact: true })
        await expand.click()
        await page.evaluate(() => window.__adapterFixture.jump('10000000-0000-4000-8000-000000000150'))
        await page.evaluate(async () => {
          for (let index = 0; index < 12; index++) await new Promise(requestAnimationFrame)
        })
        await page.evaluate((id) => window.__adapterFixture.jump(id), latest)
        await page.getByRole('button', { name: 'Show less', exact: true }).waitFor()
        const actions = page.getByRole('button', { name: 'Message actions', exact: true }).last()
        await actions.click()
        await page.getByRole('menu', { name: 'Message actions', exact: true }).waitFor()
        await page.locator('[data-virtual-transcript]').evaluate((node) => { node.parentElement.parentElement.scrollTop = 0 })
        assert.equal(await page.getByRole('menu', { name: 'Message actions', exact: true }).count(), 1)
        await page.keyboard.press('Escape')
      }
      if (mode === 'form') {
        await page.evaluate(() => window.__adapterFixture.jump('10000000-0000-4000-8000-000000001099'))
        const form = page.getByTestId('app-setup-own-app')
        await form.waitFor()
        await form.locator('input').nth(0).fill('fixture-client')
        await form.locator('input').nth(1).fill('fixture-only')
        await form.locator('input').nth(1).blur()
        await page.getByTestId('adapter-history').evaluate((node) => { node.scrollTop = 0 })
        await page.evaluate(async () => {
          for (let index = 0; index < 12; index++) await new Promise(requestAnimationFrame)
        })
        assert.equal(await form.locator('input').nth(0).inputValue(), 'fixture-client')
        assert.equal(await form.locator('input').nth(1).inputValue(), 'fixture-only',
          'blurred dirty secret remains in component')
      }
      if (mode === 'brief' || mode === 'voice') {
        assert.equal(await page.locator('[data-virtual-transcript]').evaluate((node) =>
          Boolean(node.closest('[aria-live]'))), false, 'scrolling history is outside the live announcer')
        assert.ok(await page.locator('[aria-live="polite"]').count() > 0)
      }
      await page.screenshot({ path: resolve(directory, `${width}-${mode}-adapter.png`) })
      assert.deepEqual(errors, [])
      console.log(`adapter PASS ${width}px ${mode}`)
      await page.close()
    }
  }
}
