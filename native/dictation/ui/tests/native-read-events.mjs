// Run against an owned Windows debug candidate; does not start or modify an installed app.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(new URL('../../../../admin/package.json', import.meta.url))('playwright-core')
const endpoint = process.env.DICTATION_CDP
assert.ok(endpoint, 'Set DICTATION_CDP to the owned Windows candidate debugging endpoint.')
const browser = await chromium.connectOverCDP(endpoint)
try {
  const page = browser.contexts().flatMap(context => context.pages())
    .find(candidate => candidate.url() === 'http://dictation.localhost/')
  assert.ok(page, 'The native dictation window must be open.')
  await page.locator('#status').waitFor({ state: 'attached' })
  const events = await page.evaluate(async () => {
    let count = 0
    const unlisten = await window.__TAURI__.event.listen('dictation-updated', () => count++)
    try {
      for (let round = 0; round < 20; round++) {
        await Promise.all(['status', 'settings', 'history', 'notes', 'dictionary', 'models']
          .map(action => window.__TAURI__.core.invoke('dictation_local', { action, payload: { query: '' } })))
      }
      await new Promise(resolve => setTimeout(resolve, 1500))
      return count
    } finally { unlisten() }
  })
  // The observer may publish real changes. Reads must not cause a self-sustaining cascade.
  assert.ok(events < 12, `Read-only refresh caused ${events} change events.`)
  console.log(`Native read-event regression passed (${events} observed updates).`)
} finally {
  await browser.close()
}
