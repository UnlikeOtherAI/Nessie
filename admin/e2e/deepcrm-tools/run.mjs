#!/usr/bin/env node
// DeepCRM's agent tools in the admin, rendered
// (docs/plans/2026-09-28-deepcrm-agent-tools/waves-and-verification.md →
// "Browser — test:e2e:deepcrm-tools", cases 38–46). A pure fixture suite over
// a stubbed ApiClient (`fixture-server.ts`): the real Access tab and picker,
// app page, Clients CRM settings and approval card, no database.
//
// What it pins (docs/standards/deepcrm.md):
// - 38 the owner's Access tab: the DeepCRM section closed at rest with its
//   count, DeepCRM's eight groups in DeepCRM's order, an explicit row's
//   caption and a stale grant's, a mixed group switch, and Save sending the
//   batch grant before the agent PUT — and nothing after a refused batch;
// - 39 a member: standard rows theirs, explicit rows disabled, the owner-only
//   note once, and a group switch that moves the standard rows only;
// - 40 a reader of someone else's agent, and the Personal Assistant;
// - 41 no team with DeepCRM: no section, the doorway for an owner and a member;
// - 42 two teams: a section each, named for its team;
// - 43 the app page in each state with About's groups, Refresh and Sync as me
//   pressed, and the Agents tab's Choose tools and where it lands;
// - 44 Customer records to the team's DeepCRM connection, tool grants and sync;
// - 45 the approval card for each viewer, decided and pending, and on a phone;
// - 46 a DeepCRM deploy redrawing the open section from one realtime frame;
// - 47 a DeepCRM run's thought process: each step in words, no arguments.
//
// Every state is shot at 1280 and 390 px under e2e/screenshots/deepcrm-tools/
// with no sideways scroll.
import { mkdir } from 'node:fs/promises'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { SHOTS, VIEWPORTS } from './helpers.mjs'
import {
  accessArrival, accessMember, accessNotSetUp, accessOwner, accessReadOnlyAndAssistant, accessTwoTeams,
  accessRetiredGrant, toolsChangedLive,
} from './steps-access.mjs'
import { appAgentsTab, appRefreshAndSync, appStates, crmSettings } from './steps-app.mjs'
import { approvalCards } from './steps-approvals.mjs'
import { thoughtProcess } from './steps-thought.mjs'

const CASES = [
  ['38 access-owner', accessOwner],
  ['38 retired grant', accessRetiredGrant],
  ['38 access-arrival', accessArrival],
  ['39 access-member', accessMember],
  ['40 access-readonly and access-pa', accessReadOnlyAndAssistant],
  ['41 access-not-set-up', accessNotSetUp],
  ['42 access-two-teams', accessTwoTeams],
  ['43 app states', appStates],
  ['43 app refresh and sync', appRefreshAndSync],
  ['43 app agents tab', appAgentsTab],
  ['44 crm settings', crmSettings],
  ['45 approval cards', approvalCards],
  ['46 tools-changed-live', toolsChangedLive],
  ['47 thought-process', thoughtProcess],
]

await mkdir(SHOTS, { recursive: true })
const admin = await startAdmin({ reuseExisting: process.env.NESSIE_DEEPCRM_TOOLS_REUSE_SERVER === '1' })
const browser = await launchBrowser()
const passed = []
try {
  for (const [name, step] of CASES) {
    for (const viewport of VIEWPORTS) {
      await step(browser, viewport)
      console.log(`ok  ${name} at ${viewport.width}`)
    }
    passed.push(name)
  }
  console.log(`DeepCRM tools proofs passed (${passed.length} steps at 1280 and 390); screenshots: ${SHOTS}`)
} catch (error) {
  console.error(`passed before the failure: ${passed.join('; ') || 'none'}`)
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
