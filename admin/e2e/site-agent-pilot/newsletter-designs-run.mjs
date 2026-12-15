import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startSiteAgentFixture } from './fixture-server.mjs'
import { verifyNewsletterDesignsFlow } from './newsletter-designs-flow.mjs'

const evidence = process.env.SITE_AGENT_PILOT_EVIDENCE_DIR
if (!evidence) throw new Error('Set SITE_AGENT_PILOT_EVIDENCE_DIR outside the worktree.')
const directory = resolve(evidence)
const fixture = await startSiteAgentFixture({ entries: ['newsletter-designs'] })
let browser
try {
  await mkdir(directory, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) await verifyNewsletterDesignsFlow({ browser, directory, width, origin: ADMIN_URL })
  console.log(`Actual newsletter design store and brand page tools passed at both widths. Evidence: ${directory}`)
} catch (error) {
  console.error(`Newsletter designs source fixture: ${fixture.output().slice(-6000)}`)
  throw error
} finally { await browser?.close(); await fixture.close() }
