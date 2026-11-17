import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { verifyCardOperations } from './card-operations.mjs'
import { verifyArchivedCards } from './archived-cards.mjs'
import { inspect, invoke, semantic, clickObserved } from './page-driver.mjs'

const evidence = resolve(process.env.SITE_AGENT_CANVAS_EVIDENCE_DIR ?? '')
const fromRepo = relative(REPO_ROOT, evidence)
assert.ok(process.env.SITE_AGENT_CANVAS_EVIDENCE_DIR && fromRepo
  && (fromRepo.startsWith('..') || isAbsolute(fromRepo)), 'Set evidence outside the worktree')
await mkdir(evidence, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
let browser
const records = []
const native = process.env.SITE_AGENT_CARDS_NATIVE === '1'
try {
  browser = native ? withShellBoot(await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true,
    args: ['--enable-features=WebMCP,WebMCPTesting'] })) : await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await verifyCardOperations({ page, width, inspect, invoke, semantic, clickObserved,
      url: `${ADMIN_URL}/e2e/site-agent-canvases/index.html?surface=kanban&crowded=1${native ? '&native=1' : ''}` })
    await verifyArchivedCards({ page, width, inspect, invoke, semantic, clickObserved,
      url: `${ADMIN_URL}/e2e/site-agent-canvases/index.html?surface=kanban&crowded=1${native ? '&native=1' : ''}` })
    assert.deepEqual(errors, [])
    await page.screenshot({ path: resolve(evidence, `cards-${width}.png`) })
    records.push({ width, transport: native ? 'native WebMCP' : 'page MCP', cardOpen: true,
      archivedScrollAndOpen: true, archivedDestinationRefused: true, independentColumnScroll: true,
      columnMove: true, managedRefused: true, readOnly: true })
    await context.close()
  }
  await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ records }, null, 2))
  console.log(JSON.stringify({ status: 'passed', records }))
} finally {
  await browser?.close()
  await stopProcess(admin)
}
