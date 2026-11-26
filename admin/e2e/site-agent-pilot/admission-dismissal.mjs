import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { closeChatRail, openChatDoorway } from './header-doorway.mjs'

/** Exercise host dismissal before an SDK exists, including admission retry. */
export const verifyAdmissionDismissal = async ({ page, directory, origin, width }) => {
  const disabled = { json: { enabled: false, canTeach: false } }
  const refused = { headers: { 'x-fixture-admission-failed': '1' }, json: {} }
  let pending
  let outcome = disabled
  let reads = 0
  const responses = new Set()
  const endpoint = `${origin}/__site-agent-fixture/pilot`
  const pilotRoute = (route) => {
    reads += 1
    const response = (pending?.promise ?? Promise.resolve(outcome)).then((reply) => route.fulfill(reply))
    responses.add(response)
    return response.finally(() => responses.delete(response))
  }
  const respond = async (reply) => {
    outcome = reply
    pending?.resolve(reply)
    pending = undefined
    // Finish in-flight fulfillment before changing navigation or interception patterns.
    await Promise.all(responses)
  }
  await page.route(endpoint, pilotRoute)
  try {
    for (const hasHelp of [false, true]) {
      const path = hasHelp ? '/admin/site-agents' : '/projects'
      pending = Promise.withResolvers()
      const initialReads = reads
      await page.goto(`${origin}${path}?fixturePilot=1`)
      const connecting = page.getByRole('status', { name: 'Connecting to this page…', exact: true })
      await openChatDoorway(page, { hasHelp })
      await connecting.waitFor()
      await closeChatRail(page, { hasHelp })
      await openChatDoorway(page, { hasHelp })
      await connecting.waitFor()
      assert.ok(reads > initialReads, 'Admission must be pending before its controlled failure')
      await respond(refused)
      const failure = page.getByRole('alert').filter({ hasText: 'The assistant could not connect to this page.' })
      await failure.waitFor()
      await page.screenshot({ path: resolve(directory, `admission-failed-${hasHelp}-${width}.png`) })
      await closeChatRail(page, { hasHelp })
      await page.screenshot({ path: resolve(directory, `admission-closed-${hasHelp}-${width}.png`) })
      await openChatDoorway(page, { hasHelp })
      const previousReads = reads
      outcome = disabled
      const [response] = await Promise.all([
        page.waitForResponse(endpoint),
        page.getByRole('button', { name: 'Try again', exact: true }).click(),
      ])
      await failure.waitFor()
      assert.ok(reads > previousReads, 'Retry must repeat admission')
      assert.deepEqual(await response.json(), disabled.json)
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
    await respond(disabled)
    await page.unroute(endpoint, pilotRoute)
    await page.evaluate(() => {
      localStorage.removeItem('nessie.help.site-agent:/projects')
      localStorage.removeItem('nessie.help.global-fixture')
    })
  }
}
