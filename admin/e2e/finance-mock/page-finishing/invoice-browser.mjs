import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../../navigation/lib/config.mjs'

export const invoiceBrowser = async (page, output, receipts, width) => {
  page.setDefaultTimeout(20000)
  page.setDefaultNavigationTimeout(120000)
  const errors = [], requests = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
  const screen = id => page.locator(`[data-finance-screen="${id}"], [data-finance-task="${id}"]`).last()
  const ready = async id => {
    await screen(id).waitFor({ state: 'visible' })
    await page.evaluate(async () => (await import('/src/navigation/transition-state.ts')).whenStackSettled())
    await page.evaluate(() => document.fonts.ready)
  }
  const button = name => page.getByRole('button', { name, exact: true })
  const click = async (name, id) => { await button(name).click(); if (id) await ready(id) }
  const start = async (assistant = false) => {
    await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?entry=menu${assistant ? '&assistant=1' : ''}`,
      { waitUntil: 'domcontentloaded' })
    await page.getByRole('navigation', { name: 'Finance', exact: true }).getByRole('link', { name: 'Invoices', exact: true }).click()
    await ready('invoices')
  }
  const press = async (id, destination) => {
    await page.locator(`button[data-finance-node="${id}"]`).filter({ visible: true }).click()
    if (destination) await ready(destination)
  }
  const capture = async name => {
    await page.evaluate(async () => Promise.all(document.getAnimations()
      .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => undefined))))
    const scroll = await page.getByRole('dialog').count()
      ? page.getByRole('dialog').locator('.overflow-y-auto').first() : page.locator('.admin-page-body').last()
    const size = await scroll.evaluate(element => ({ height: element.clientHeight, content: element.scrollHeight }))
    const segments = Math.max(1, Math.ceil(size.content / Math.max(1, size.height)))
    const paths = []
    for (let segment = 0; segment < segments; segment++) {
      await scroll.evaluate((element, top) => { element.scrollTop = top }, segment * size.height)
      const path = resolve(output, `${name}-${width}-${segment}.png`)
      await page.screenshot({ path, animations: 'disabled' })
      paths.push(path)
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name)
    const ids = await page.locator('[id]').evaluateAll(elements => elements.map(element => element.id))
    assert.equal(new Set(ids).size, ids.length, `${name}: duplicate IDs`)
    assert.deepEqual(errors, [], `${name}: runtime errors`)
    assert.deepEqual(requests, [], `${name}: API requests`)
    receipts.push({ name, width, paths,
      text: await page.locator('[data-finance-screen]').filter({ visible: true }).last().innerText(),
      dialogs: await page.getByRole('dialog').count() })
    await scroll.evaluate(element => { element.scrollTop = 0 })
  }
  const records = () => page.evaluate(async () => {
    const { updateFinanceMock } = await import('/src/components/features/finance/mock-store.ts')
    let result
    updateFinanceMock(session => { result = structuredClone(session.records); return session })
    return result
  })
  await mkdir(output, { recursive: true })
  const failure = async error => {
    await page.screenshot({ path: resolve(output, `failure-${width}.png`) }).catch(() => undefined)
    await writeFile(resolve(output, `failure-${width}.json`), JSON.stringify({ error: String(error), errors, requests,
      text: await page.locator('body').innerText() }, null, 2))
  }
  return { page, screen, ready, button, click, press, start, capture, records, failure }
}
