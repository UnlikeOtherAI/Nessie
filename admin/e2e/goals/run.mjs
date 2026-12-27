import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = resolve(process.env.NESSIE_GOALS_ARTIFACTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots'), 'goals')
await mkdir(screenshots, { recursive: true })
const server = await startAdmin({ reuseExisting: process.env.NESSIE_GOALS_REUSE_SERVER === '1' })
let browser
try {
  browser = await launchBrowser()
  const html = await (await fetch(ADMIN_URL)).text()
  assert(html.includes('@vite/client'), 'The dedicated fixture uses the live Vite server')
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/goals/index.html`)
    const goal = page.getByTestId('conversation')
    await goal.getByRole('button', { name: 'Pause', exact: true }).click()
    await goal.getByRole('button', { name: 'Resume', exact: true }).waitFor()
    await goal.getByText('Paused', { exact: true }).waitFor()
    assert.equal(await goal.getByText('Working', { exact: true }).count(), 0, 'a paused goal is not working')
    assert.equal(await page.evaluate(() => window.__goalPosts.at(-1).body.revision), 2)
    await goal.getByRole('button', { name: 'Resume', exact: true }).click()
    await goal.getByRole('button', { name: 'Pause', exact: true }).waitFor()
    await goal.getByText('Active', { exact: true }).waitFor()
    await page.getByTestId('revoked').getByRole('button', { name: 'Stop', exact: true }).click()
    await page.getByTestId('revoked').getByRole('button', { name: 'Stop', exact: true }).waitFor({ state: 'hidden' })
    await page.getByTestId('ticket').getByRole('button', { name: 'Pause', exact: true }).waitFor()
    const amendment = 'Ask in this conversation to amend the goal.'
    await goal.getByText(amendment, { exact: true }).waitFor()
    assert.equal(await page.getByTestId('ticket').getByText(amendment, { exact: true }).count(), 0)
    const activation = page.getByTestId('ticket-activation')
    const activate = activation.getByRole('button', { name: 'Run as goal', exact: true })
    await activate.click()
    await activation.getByRole('button', { name: 'Pause', exact: true }).waitFor()
    assert.match(await page.evaluate(() => window.__goalPosts.at(-1).path), /\/activate$/)
    assert.equal(await goal.getByText('Old objective', { exact: true }).count(), 0)
    await page.getByTestId('set-goal').click()
    const [send] = await page.evaluate(() => window.__goalComposerSends)
    assert.equal(send.explicitGoalIntent, true)
    assert.match(send.content, /Find cake boxes/)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    await page.screenshot({ path: resolve(screenshots, `goals-${width}.png`), fullPage: true })
    await page.goto(`${ADMIN_URL}/e2e/goals/index.html?scenario=recovery`)
    await activate.click()
    await activation.getByRole('alert').waitFor()
    await activate.click()
    await activation.getByText('Could not load this goal.', { exact: false }).first().waitFor()
    assert.equal(await activation.getByRole('alert').count(), 0, 'the old activation failure has cleared')
    assert.equal(await activate.count(), 0, 'retry the read without reactivating')
    await activation.getByRole('button', { name: 'Retry', exact: true }).click()
    await activation.getByRole('button', { name: 'Pause', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.__goalPosts.length), 2, 'only the two activation attempts posted')
    await page.goto(`${ADMIN_URL}/e2e/goals/index.html?scenario=revision`)
    for (const section of ['conversation', 'ticket']) {
      const card = page.getByTestId(section)
      const pause = card.getByRole('button', { name: 'Pause', exact: true })
      const attempts = () => page.evaluate(() => window.__goalPosts.map(post => post.body.revision))
      const before = await attempts()
      await pause.click()
      await card.getByRole('alert').waitFor()
      await card.getByText('Compare eclipse dates', { exact: true }).waitFor()
      await card.getByText('Include the year', { exact: true }).waitFor()
      assert.deepEqual(await attempts(), [...before, 2], 'a refusal refreshes the goal without replaying Pause')
      await pause.click()
      await card.getByText('Paused', { exact: true }).waitFor()
      assert.equal(await card.getByRole('alert').count(), 0)
      assert.deepEqual(await attempts(), [...before, 2, 3], 'only a new press can act on the revised goal')
    }
    await page.goto(`${ADMIN_URL}/e2e/goals/index.html?viewer=reader`)
    const ticket = page.getByTestId('ticket')
    await ticket.getByTestId('goal-controls').waitFor()
    await activation.waitFor()
    assert.equal(await ticket.getByRole('button').count(), 0)
    assert.equal(await activation.getByRole('button').count(), 0)
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('Goal controls: desktop/mobile Pause, Resume, revoked-source Stop and ticket doorway passed')
} finally { if (browser) await browser.close(); await stopProcess(server) }
