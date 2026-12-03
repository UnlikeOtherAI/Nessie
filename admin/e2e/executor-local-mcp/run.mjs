import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The executor's local-MCP surface: the reviewed policy naming servers, the
 * availability of each named server with the reason when it is not, and
 * Kelpie's last-observed instance inventory with its pairing state.
 *
 * A pure fixture suite — the real detail panel over a stubbed access view —
 * so it needs the admin and nothing behind it. Every state is its own
 * scenario and its own screenshot, because the states are the feature:
 * "not installed" and "installed but nothing answered" send a person to
 * opposite machines, and a stale inventory rendered as current is the one
 * lie this screen must never tell.
 */

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/executor-local-mcp')

// Wait for the section under test, or fail saying what rendered instead. A
// bare locator timeout hides the page; the page's own text names the cause
// at once.
const waitForHeading = async (page, heading, scenario) => {
  try {
    await page.getByText(heading, { exact: true }).waitFor()
  } catch (error) {
    const path = resolve(screenshots, `${scenario}-failed.png`)
    await page.screenshot({ fullPage: true, path })
    const text = (await page.locator('body').innerText()).trim()
    throw new Error(
      `${scenario}: "${heading}" never rendered. The page shows instead:\n${text}\n(screenshot: ${path})`,
      { cause: error },
    )
  }
}

// Each case: the scenario, the texts that must render, and texts that must
// NOT render — the dangerous reading each state has to rule out. The "Local
// apps" heading itself is the readiness gate below, matched on the DOM text
// of every panel scenario; it does not belong in `must`, because the label
// renders uppercased and `innerText` reads it as "LOCAL APPS".
const cases = [
  {
    scenario: 'available',
    must: [
      'available',
      'Ondrej’s MacBook Pro',
      'MacBookPro18,2',
      'Ondrej’s iPhone',
      'paired',
      'pair on the device',
      'Open Kelpie on this device to pair it before an agent can use it.',
      'ci-runner-2',
      'last seen',
    ],
    mustNot: ['Install Kelpie', '192.168.1.20:8421', '1512×982'],
  },
  {
    scenario: 'not-installed',
    must: [
      'not installed',
      'Install Kelpie on this computer to use it.',
    ],
    // The pairing affordance by its own words. A bare 'paired' also matches
    // the panel's standing "paired executors run only the reviewed local
    // policy" boundary note, which has nothing to do with a Kelpie device.
    mustNot: ['no browser announced itself', 'pair on the device'],
  },
  {
    scenario: 'launch-failed',
    must: [
      'launch failed',
      'Kelpie could not start. Check it on the computer.',
    ],
    mustNot: ['not installed on this computer'],
  },
  {
    scenario: 'handshake-failed',
    must: [
      'connection failed',
      'Kelpie started but could not connect. Check it on the computer.',
    ],
    mustNot: ['not installed on this computer', 'could not start it'],
  },
  {
    scenario: 'unsupported-platform',
    must: ['unsupported platform', 'Kelpie cannot run on this computer’s platform.'],
    mustNot: ['not installed on this computer'],
  },
  {
    scenario: 'not-probed',
    must: ['not checked', 'Kelpie has not been checked yet.'],
    mustNot: ['not installed on this computer'],
  },
  {
    scenario: 'no-browsers',
    must: [
      'available',
      'No nearby browsers found. Open Kelpie on the device you want to use.',
    ],
    mustNot: ['not installed on this computer', 'has not probed the network'],
  },
  {
    scenario: 'unprobed-inventory',
    must: ['available', 'Nearby Kelpie devices have not been checked yet.'],
    mustNot: ['no browser announced itself'],
  },
  {
    scenario: 'stale',
    must: ['observed', 'last seen'],
    mustMatch: [/observed \d+ d ago/, /last seen \d+ d ago/],
    mustNot: ['just now'],
  },
  {
    scenario: 'never-heard',
    must: [
      'The computer has not reported whether these apps are available yet.',
      'never reported',
      'This app is permitted, but the computer has not reported its status yet.',
    ],
    // The availability pills by their own words. A bare 'available' also
    // matches the executor's scope line ("available only to entitled
    // organization work"), which says nothing about an MCP server.
    mustNot: ['not in the last report', 'Kelpie 0.1.11', 'tools listed'],
  },
  {
    scenario: 'named-unreported',
    must: [
      'not in the last report',
      'This app is permitted, but the computer did not include it in its last update.',
    ],
    mustNot: ['has never reported local MCP status'],
  },
  {
    scenario: 'policy-named',
    must: ['Local apps (1):', 'kelpie'],
    mustNot: ['none named'],
  },
  {
    scenario: 'policy-coding-sessions',
    must: [
      'Local apps (2):',
      'Coding agents on this computer: Claude Code (accept edits, 3 pre-allowed commands) '
        + 'and Codex (sandbox workspace-write) in nessie',
      'Each agent may keep up to 3 sessions open at once for the person it works for.',
      // Which pull-request commands it may run unasked decides whether a ticket reaches a merge there.
      'Claude Code must ask before gh pr checks and gh pr merge, so work here stops at an open pull request.',
      'Given the variables CLAUDE_CONFIG_DIR.',
      'They work as this computer’s user, with its files and logins.',
      'sha256:1a2b3c4d5e6f',
    ],
    // A provider's turn budget in dollars stays off the page; a missing fact never reads as "null".
    mustNot: ['none selected', 'null', 'undefined', '$5', 'spending limit'],
  },
  {
    scenario: 'policy-ticket-questions',
    must: [
      'Ticket agents may answer ordinary engineering questions in their own Claude Code or Codex session. '
        + 'Approvals, secrets and sign-ins still wait for the owner.',
      'Models this revision names for agents to pick — Claude Code: claude-opus-5-5 and claude-sonnet-5-5; '
        + 'Codex: gpt-6.2-sol.',
    ],
    mustNot: ['may not answer', 'turns down', 'default model'],
  },
  {
    // Owner answers on, no ticketQuestions, empty model lists: nothing reads as agent answers or default-only.
    scenario: 'policy-owner-answers',
    must: [
      'Ticket agents may not answer questions in their Claude Code or Codex sessions. Every question, '
        + 'approval and secret waits for the owner.',
      'Models this revision names for agents to pick — Claude Code: none; Codex: none.',
    ],
    mustNot: ['may answer ordinary', 'default model'],
  },
  {
    scenario: 'policy-older-coding',
    must: [
      'This revision doesn’t send Claude Code or Codex prompts to Nessie.',
      'This revision names no models, so sessions always start with the computer’s default model.',
    ],
    mustNot: ['may answer ordinary', 'waits for the owner', 'agents to pick'],
  },
  {
    scenario: 'policy-none-named',
    must: [
      'Local apps: none selected.',
      'Choose an app on the computer before an agent can use its tools.',
    ],
    mustNot: ['Local apps (0)'],
  },
  {
    // The one prepared change whose stored JSON tells a person nothing: it
    // names an agent and a state and no operation at all, because the set is
    // derived from the reviewed revision when it is applied. So the
    // confirmation has to name the agent and list what it is about to be able
    // to run — and must not list the one operation only a person may issue.
    scenario: 'whole-suite-grant',
    must: [
      'Browse files',
      'Read files',
      'Edit draft copies',
      'Run permitted programs',
      'Review draft changes',
    ],
    mustNot: ['workspace.promote', 'agent_executor_grant'],
  },
]

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  const context = await browser.newContext({ viewport: { height: 1000, width: 900 } })
  const page = await context.newPage()
  await mkdir(screenshots, { recursive: true })
  for (const testCase of cases) {
    // A cold Vite compile of the first scenario can outlast the default 30 s.
    await page.goto(`${ADMIN_URL}/e2e/executor-local-mcp/index.html?scenario=${testCase.scenario}`, { timeout: 90_000 })
    // Readiness is the heading of the section under test, rather than the
    // executor's label: the label renders for every scenario whether or not
    // this panel mounted, so it would go green on a page that failed to
    // render the thing being asserted.
    const reviewing = testCase.scenario.startsWith('policy-') || testCase.scenario === 'whole-suite-grant'
    await waitForHeading(page, reviewing ? 'Review prepared executor change' : 'Local apps', testCase.scenario)
    const text = await page.locator('body').innerText()
    for (const expected of testCase.must) {
      assert.ok(text.includes(expected), `${testCase.scenario}: missing "${expected}"`)
    }
    for (const pattern of testCase.mustMatch ?? []) {
      assert.match(text, pattern, `${testCase.scenario}: missing ${pattern}`)
    }
    for (const forbidden of testCase.mustNot) {
      assert.ok(!text.includes(forbidden), `${testCase.scenario}: should not render "${forbidden}"`)
    }
    const path = resolve(screenshots, `${testCase.scenario}.png`)
    await page.screenshot({ fullPage: true, path })
    console.log(`executor-local-mcp: ${testCase.scenario} -> ${path}`)
  }
  await context.close()
  console.log(`Executor local MCP proofs passed: ${cases.length} scenarios`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
