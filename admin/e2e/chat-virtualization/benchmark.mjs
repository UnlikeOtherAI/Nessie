import { ADMIN_URL } from '../navigation/lib/config.mjs'

/** Alternate both warmed modes in one JS context; record React work without network or settle time. */
export const runBenchmarks = async (browser, counts = [5, 20, 40, 41, 2000]) => {
  const results = []
  const page = await browser.newPage({ viewport: { width: 1280, height: 844 } })
  await page.addInitScript(() => localStorage.setItem('nessie.language', 'en-GB'))
  await page.goto(`${ADMIN_URL}/e2e/chat-virtualization/index.html?count=5`,
    { waitUntil: 'domcontentloaded', timeout: 120_000 })
  await page.waitForFunction(() => window.__benchmarkMount && window.__virtualFixture)
  // Warm both render paths at every size in this same JS context before collecting trials.
  for (const count of [...counts].reverse()) {
    for (const baseline of [true, false]) {
      await page.evaluate(({ count, baseline }) => window.__benchmarkMount(count, baseline), { count, baseline })
      await page.evaluate(async () => {
        for (let index = 0; index < 12; index++) await new Promise(requestAnimationFrame)
      })
    }
  }
  for (const count of counts) {
    for (let trial = -1; trial < 3; trial++) {
      for (const baseline of trial % 2 ? [false, true] : [true, false]) {
        await page.evaluate(({ count, baseline }) => window.__benchmarkMount(count, baseline), { count, baseline })
        await page.evaluate(async () => {
          for (let index = 0; index < 12; index++) await new Promise(requestAnimationFrame)
        })
        const mount = await page.evaluate(() => {
          const commits = [...window.__virtualFixture.renderDurations]
          const total = commits.reduce((sum, duration) => sum + duration, 0)
          window.__virtualFixture.renderDurations.length = 0
          window.__virtualFixture.append()
          return { total, commits }
        })
        await page.evaluate(async () => {
          for (let index = 0; index < 8; index++) await new Promise(requestAnimationFrame)
        })
        const append = await page.evaluate(() => ({
          total: window.__virtualFixture.renderDurations.reduce((sum, duration) => sum + duration, 0),
          commits: [...window.__virtualFixture.renderDurations],
        }))
        if (trial >= 0) results.push({ count, trial, mode: baseline ? 'baseline' : 'virtual', mountRenderMs: mount.total, mountCommits: mount.commits,
          appendRenderMs: append.total, appendCommits: append.commits })
      }
    }
  }
  await page.close()
  return results
}
