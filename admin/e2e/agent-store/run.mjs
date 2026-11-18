import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { openContext, prepare, VIEWPORTS } from './helpers.mjs'
import { doorwaySteps } from './steps-doorways.mjs'
import { fitSteps } from './steps-fit.mjs'
import { installSteps } from './steps-install.mjs'
import { listingSteps } from './steps-listing.mjs'
import { providedSteps } from './steps-provided.mjs'
import { publishSteps } from './steps-publish.mjs'
import { reviewSteps } from './steps-review.mjs'
import { storeSteps } from './steps-store.mjs'

/**
 * The Agent Store's screens, in the real components over a stubbed API
 * (docs/plans/2026-10-05-agent-store/04-ui.md; the cases are rows 23–29 of
 * 05-delivery.md → Verification).
 *
 * What a settled screenshot alone cannot show is asserted in each step file:
 * what a card says from true counts, that narrowing happens on the server,
 * what each doorway posts, and that a control a person may not use stays on
 * screen with the reason. At 1280 and 390 px. Pure fixture: no API, no
 * database. `AGENT_STORE_STEPS` and `AGENT_STORE_VIEWPORTS` (`desktop`,
 * `phone`) run a subset while working on one.
 */

const only = process.env.AGENT_STORE_STEPS?.split(',').map((step) => step.trim()).filter(Boolean)
const steps = [
  ['store', storeSteps],
  ['provided', providedSteps],
  ['listing', listingSteps],
  ['install', installSteps],
  ['publish', publishSteps],
  ['review', reviewSteps],
  ['doorways', doorwaySteps],
  ['fit', fitSteps],
].filter(([name]) => !only || only.includes(name))

const viewportNames = process.env.AGENT_STORE_VIEWPORTS?.split(',').map((name) => name.trim()).filter(Boolean)
const viewports = VIEWPORTS.filter((viewport) => !viewportNames || viewportNames.includes(viewport.name))

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await prepare()
  for (const viewport of viewports) {
    const context = await openContext(browser, viewport)
    for (const [name, run] of steps) {
      console.log(`agent-store: ${name} at ${viewport.name}`)
      await run(context, viewport, browser)
    }
    await context.close()
  }
  console.log('agent-store: all steps passed')
} finally {
  await browser.close()
  await stopProcess(admin)
}
