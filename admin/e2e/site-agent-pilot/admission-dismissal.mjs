import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { closeChatRail, openChatDoorway } from './header-doorway.mjs'

/** Exercise host dismissal before an SDK exists, including admission retry. */
export const verifyAdmissionDismissal = async ({ page, directory, origin, width }) => {
  let release
  let outcome = 'pending'
  let reads = 0
  const endpoint = `${origin}/__site-agent-fixture/pilot`
  await page.route(endpoint, async (route) => {
    reads += 1
    if (outcome === 'pending') await new Promise((resolve) => { release = resolve })
    await route.fulfill(outcome === 'failed'
      ? { headers: { 'x-fixture-admission-failed': '1' }, json: {} }
      : { json: { enabled: false, canTeach: false } }).catch(() => {
      // Dismissal/navigation may cancel this intentionally held request; the visible-state assertions still gate the flow.
    })
  })
  try {
    for (const hasHelp of [false, true]) {
      const path = hasHelp ? '/admin/site-agents' : '/projects'
      outcome = 'pending'
      await page.goto(`${origin}${path}?fixturePilot=1`)
      await openChatDoorway(page, { hasHelp })
      await page.getByRole('status').filter({ hasText: 'Connecting to this page…' }).waitFor()
      await closeChatRail(page, { hasHelp })
      await openChatDoorway(page, { hasHelp })
      await page.getByRole('status').filter({ hasText: 'Connecting to this page…' }).waitFor()
      outcome = 'failed'
      assert.ok(release, 'Admission must be pending before its controlled failure')
      release()
      release = undefined
      const failure = page.getByRole('alert').filter({ hasText: 'The assistant could not connect to this page.' })
      await failure.waitFor()
      await page.screenshot({ path: resolve(directory, `admission-failed-${hasHelp}-${width}.png`) })
      await closeChatRail(page, { hasHelp })
      await page.screenshot({ path: resolve(directory, `admission-closed-${hasHelp}-${width}.png`) })
      await openChatDoorway(page, { hasHelp })
      const previousReads = reads
      outcome = 'disabled'
      await Promise.all([
        page.waitForResponse(endpoint),
        page.getByRole('button', { name: 'Try again', exact: true }).click(),
      ])
      await failure.waitFor()
      assert.ok(reads > previousReads, 'Retry must repeat admission')
      assert.equal(await page.locator('[data-nessie-embed-host]').count(), 0)
      await closeChatRail(page, { hasHelp })
      await page.reload()
      await page.getByRole('heading', { name: hasHelp ? 'Site agents' : 'Projects', exact: true }).waitFor()
      await page.getByTestId('help-rail').waitFor({ state: 'hidden' })
      await openChatDoorway(page, { hasHelp })
      await failure.waitFor()
      await closeChatRail(page, { hasHelp })
    }
  } finally {
    release?.()
    await page.unroute(endpoint)
    await page.evaluate(() => {
      localStorage.removeItem('nessie.help.site-agent:/projects')
      localStorage.removeItem('nessie.help.global-fixture')
    })
  }
}
