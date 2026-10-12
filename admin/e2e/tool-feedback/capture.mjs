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
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    for (const state of ['empty', 'returning', 'detail', 'group', 'denied', 'loading', 'error', 'paged']) {
      await page.goto(`${ADMIN_URL}/e2e/tool-feedback/index.html?state=${state}`)
      await page.locator('[data-testid^="tool-feedback-"]').waitFor()
      await page.screenshot({ path: resolve(directory, `${state}-${width}.png`), fullPage: true })
      if (errors.length) throw new Error(errors.join('\n'))
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
      if (overflow) throw new Error(`Horizontal page overflow in ${state} at ${width}`)
    }
    await page.close()
  }
  console.log(`Screenshots verified: ${directory}`)
} finally { await browser?.close(); await stopProcess(admin) }
