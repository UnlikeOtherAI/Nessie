import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { SCREENSHOTS, createHarness } from './harness.mjs'
import { deletionCases } from './deletion.mjs'
import { listCases } from './list.mjs'
import { createdConversationCases, designerCreditCases, newAgentCases, restoredToolChoices } from './new-agent.mjs'
import { savedComputerCase, settingsCases, telephoneVoice } from './settings.mjs'
import { contextStrategyCases } from './context-strategy.mjs'
import { personalCreationCases } from './personal-creation.mjs'

/**
 * Agent setup: New agent's Create and Advanced and an agent's Settings tab,
 * in the real components over a stubbed API
 * (docs/plans/2026-10-05-agent-setup-modes.md → "Verification", cases 1–10).
 *
 * What a settled screenshot cannot show, asserted at 1280 and 390 px, with
 * the bodies the screens post read off the fixture as well as the screen:
 * New agent's landing mode and the preference it writes, the level cards,
 * what Create agent posts and the Agent Designer drafting the agent from the
 * first message (`new-agent.mjs`); and an agent's Settings tab, its level and
 * its to-dos switch, which saves as it is pressed (`settings.mjs`). The levels'
 * own screens are `e2e/model-tiers`. Every screen is photographed into
 * `~/.nessie/testing/agent-setup/` (or `AGENT_SETUP_SCREENSHOTS`).
 *
 * Pure fixture (`NESSIE_AGENT_SETUP_E2E_FIXTURE`): no API, no database. The
 * browser is pinned to en-GB, the catalogue the assertions read.
 */

const VIEWPORTS = [
  { height: 900, name: 'desktop', width: 1280 },
  { height: 844, name: 'phone', width: 390 },
]

const admin = await startAdmin()
const browser = await launchBrowser()
const shots = []
const problems = []
try {
  await mkdir(SCREENSHOTS, { recursive: true })
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({
      locale: 'en-GB',
      viewport: { height: viewport.height, width: viewport.width },
    })
    context.setDefaultNavigationTimeout(180_000)
    const harness = createHarness(context, viewport)
    try {
      if (process.argv.includes('--designer-credits-only')) {
        await designerCreditCases(harness)
      } else if (process.argv.includes('--saved-computer-only')) {
        await savedComputerCase(harness)
      } else if (process.argv.includes('--conversation-only')) {
        await createdConversationCases(harness)
      } else if (process.argv.includes('--delete-only')) {
        await deletionCases(harness)
      } else if (process.argv.includes('--list-only')) {
        await listCases(harness)
      } else if (process.argv.includes('--telephone-only')) {
        await telephoneVoice(harness)
      } else if (process.argv.includes('--personal-only')) {
        await personalCreationCases(harness)
      } else if (process.argv.includes('--draft-tools-only')) {
        await restoredToolChoices(harness)
      } else if (process.argv.includes('--settings-only')) {
        await settingsCases(harness)
      } else {
        if (!process.argv.includes('--context-only')) {
          await newAgentCases(harness)
          await settingsCases(harness)
        }
        await contextStrategyCases(harness)
      }
    } finally {
      shots.push(...harness.shots)
      problems.push(...harness.problems.map((problem) => `${viewport.name} ${problem}`))
      await context.close()
    }
    console.log(`agent setup at ${viewport.width} px: selected cases passed`)
  }
  assert.deepEqual([...new Set(problems)], [], 'no page error, console error or unanswered read')
  console.log(`Agent setup proofs passed:\n${shots.join('\n')}`)
} finally {
  if (problems.length > 0) console.error(`page problems:\n${[...new Set(problems)].join('\n')}`)
  await browser.close()
  await stopProcess(admin)
}
