import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startSiteAgentFixture } from './fixture-server.mjs'
import { verifyNewsletterFlow } from './newsletter-flow.mjs'

const evidence = process.env.SITE_AGENT_PILOT_EVIDENCE_DIR
if (!evidence) throw new Error('Set SITE_AGENT_PILOT_EVIDENCE_DIR outside the worktree.')
const directory = resolve(evidence)
const fixture = await startSiteAgentFixture({ entries: ['newsletter'] })
let browser
try {
  await mkdir(directory, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) await verifyNewsletterFlow({ browser, directory, width, origin: ADMIN_URL })
  console.log(`Actual newsletter Site agent capabilities passed at both widths. Evidence: ${directory}`)
} catch (error) {
  console.error(`Newsletter source fixture: ${fixture.output().slice(-6000)}`)
  throw error
} finally { await browser?.close(); await fixture.close() }
