import { ADMIN_URL } from '../navigation/lib/config.mjs'

/** Warm modules first; alternate modes and record React render work, excluding network and settle time. */
export const runBenchmarks = async (browser) => {
  const results = []
  const page = await browser.newPage({ viewport: { width: 1280, height: 844 } })
  await page.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
  for (const count of [5, 20, 2000]) {
    for (let trial = -1; trial < 3; trial++) {
      for (const baseline of trial % 2 ? [false, true] : [true, false]) {
        await page.goto(`${ADMIN_URL}/e2e/chat-virtualization/index.html?count=${count}${baseline ? '&baseline' : ''}`,
          { waitUntil: 'domcontentloaded', timeout: 120_000 })
        await page.waitForFunction(() => window.__virtualFixture?.renderDurations.length > 0)
        await page.evaluate(async () => {
          for (let index = 0; index < 12; index++) await new Promise(requestAnimationFrame)
        })
        const mount = await page.evaluate(() => {
          const total = window.__virtualFixture.renderDurations.reduce((sum, duration) => sum + duration, 0)
          window.__virtualFixture.renderDurations.length = 0
          window.__virtualFixture.append()
          return total
        })
        await page.evaluate(async () => {
          for (let index = 0; index < 8; index++) await new Promise(requestAnimationFrame)
        })
        const append = await page.evaluate(() =>
          window.__virtualFixture.renderDurations.reduce((sum, duration) => sum + duration, 0))
        if (trial >= 0) results.push({ count, trial, mode: baseline ? 'baseline' : 'virtual', mountRenderMs: mount,
          appendRenderMs: append })
      }
    }
  }
  await page.close()
  return results
}
