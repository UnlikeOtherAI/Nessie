import { mkdir } from 'node:fs/promises'
import { resolve, relative, isAbsolute } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const directory = process.env.TOOL_FEEDBACK_SCREENSHOTS
if (!directory) throw new Error('Set TOOL_FEEDBACK_SCREENSHOTS outside the worktree.')
const inside = relative(REPO_ROOT, resolve(directory))
if (!inside || (!inside.startsWith('..') && !isAbsolute(inside))) {
  throw new Error('Feedback screenshots must live outside this disposable worktree.')
}
await mkdir(directory, { recursive: true })
const admin = await startAdmin({ reuseExisting: process.env.TOOL_FEEDBACK_REUSE_ADMIN === '1' })
let browser
try {
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const second = 'The connection form was hard to find after app discovery'
    const screens = {
      empty: page.getByText('No procedure issues reported yet.', { exact: true }),
      returning: page.getByRole('button', { name: `Open report: ${second}`, exact: true }),
      detail: page.getByRole('heading', { name: 'App connection instructions did not name the next step' }),
      group: page.getByRole('button', { name: `Open report: ${second}`, exact: true }),
      denied: page.getByText('Only installation superusers can read these reports.', { exact: true }),
      loading: page.getByTestId('tool-feedback-list').getByRole('table'),
      error: page.getByRole('alert').filter({ hasText: 'Could not load reports.' }),
      paged: page.getByRole('button', { name: 'Next page', exact: true }),
      unavailable: page.getByText('Meaning search is unavailable.', { exact: false }),
    }
    for (const [state, ready] of Object.entries(screens)) {
      await page.goto(`${ADMIN_URL}/e2e/tool-feedback/index.html?state=${state}`)
      await ready.waitFor()
      if (state === 'group') await page.getByText('Similar procedure issues to', { exact: false }).waitFor()
      await page.screenshot({ path: resolve(directory, `${state}-${width}.png`), fullPage: true })
      if (state === 'returning') {
        await ready.click()
        await page.getByTestId('tool-feedback-detail').getByRole('heading', { name: second }).waitFor()
      }
      if (errors.length) throw new Error(errors.join('\n'))
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
      if (overflow) throw new Error(`Horizontal page overflow in ${state} at ${width}`)
    }
    await page.close()
  }
  console.log(`Screenshots verified: ${directory}`)
} finally { await browser?.close(); await stopProcess(admin) }
