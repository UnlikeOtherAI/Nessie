import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startSiteAgentFixture } from './fixture-server.mjs'
import { verifyWorkbookFlow } from './workbook-flow.mjs'

const evidence = process.env.SITE_AGENT_PILOT_EVIDENCE_DIR
if (!evidence) throw new Error('Set SITE_AGENT_PILOT_EVIDENCE_DIR outside the worktree.')
const directory = resolve(evidence)
const fixture = await startSiteAgentFixture({ entries: ['workbook'] })
let browser
try {
  await mkdir(directory, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) await verifyWorkbookFlow({ browser, directory, width, origin: ADMIN_URL })
  await writeFile(resolve(directory, 'verification.json'), JSON.stringify({
    sourceSha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    browser: browser.version(), widths: [1280, 390], primesBelow100WrittenAndReadBack: true,
    note: 'Real workbook and WebMCP owner; persistence callbacks and authentication are controlled. No live model.' }, null, 2))
  console.log(`Actual workbook Site agent capabilities passed at both widths. Evidence: ${directory}`)
} catch (error) {
  console.error(`Workbook source fixture: ${fixture.output().slice(-6000)}`)
  throw error
} finally { await browser?.close(); await fixture.close() }
