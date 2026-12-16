import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures, ids } from '../sidebar-menus/fixtures.mjs'

/**
 * The executor run launcher's eighth bundle: "Local apps on this computer".
 *
 * A pure fixture suite — the real dialog and the real API client, with the
 * runner answering `/api/**` — so it needs the admin and nothing behind it.
 * It pins three things a screenshot alone cannot:
 *
 * - the option list, in order, so a bundle cannot quietly drop out of the
 *   doorway while the schema and the worker still accept it;
 * - the availability request and the launch payload carry exactly
 *   `['mcp.tools', 'mcp.call']`, because the bundle is the whole grant and a
 *   dialog posting one operation of the pair renders identically;
 * - the dialog shows what it is handed and invents nothing: the row names a
 *   scope and nothing else, and when no candidate exists the existing
 *   explanation copy renders. That the resolver hands it nothing more — no
 *   program name, executor label or id for this bundle — is pinned on the
 *   server, in `packages/executor-manage/test/executor-availability-resolution.test.ts`.
 *
 * It refuses to adopt an admin already listening, so a run beside another
 * checkout's dev server cannot drive that checkout's dialog.
 */

const AGENT_ID = '00000000-0000-4000-8000-0000000000a7'
const PROJECT_ID = '00000000-0000-4000-8000-0000000000b7'
const THREAD_ID = '00000000-0000-4000-8000-0000000000c7'
const HANDLE = `candidate-${'7'.repeat(40)}`
const LOCAL_APPS = ['mcp.tools', 'mcp.call']
const LOCAL_APPS_DESCRIPTION = 'Programs this computer’s owner enabled in its local configuration — '
  + 'for example a local browser or a coding agent. The agent sees each program’s own tools.'

const OPTIONS = [
  ['file.list', 'List workspace files'],
  ['file.read', 'Read a workspace file'],
  ['file.write', 'Write a draft copy'],
  ['file.write+workspace.review', 'Write and review a draft copy'],
  ['browser.open+browser.observe+browser.act+sandbox.stop', 'Act in an approved site'],
  ['command.run+workspace.review+sandbox.stop', 'Run and review a workspace command'],
  ['coding.launch+coding.observe+workspace.review+sandbox.stop', 'Work in a managed Codex session'],
  ['mcp.tools+mcp.call', 'Local apps on this computer'],
]

const uuid = (tail) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/executor-run-launcher')

// One context per case: the route decides what the machine can offer, and a
// case records every request it sees so it can assert on the wire.
const openCase = async (browser, { localAppsReady, width, signedIn = false, repository = false, dm = false }) => {
  const context = await browser.newContext({ viewport: { height: 900, width } })
  if (signedIn) await context.addInitScript(() => {
    window.localStorage.setItem('nessie.admin.token', 'executor-run-launcher-fixture')
  })
  const shell = createSidebarMenuFixtures()
  const availability = []
  const launches = []
  await context.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const body = request.method() === 'POST' ? request.postDataJSON() : null
    const respond = (data) => route.fulfill({ json: { data } })
    // The session read answers signed out, which keeps the shared event
    // stream closed; the launcher's own lease notice finds no lease here.
    if (path === '/api/v1/billing-platform/billing/capability' && signedIn) return respond({
      canManageBilling: false, canReadTeamUsage: false, canReadStatement: false,
      scope: { organisationId: ids.org, teamId: ids.team,
        tokenVersion: 7, userId: ids.user },
    })
    if (path.startsWith('/api/auth/') && signedIn) return shell.respond(route)
    if (path.startsWith('/api/auth/')) {
      return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHENTICATED', message: 'fixture' } } })
    }
    if (path === '/api/v1/executors/executor-leases' && request.method() === 'GET') return respond([])
    if (path === '/api/v1/executors/executor-availability') {
      availability.push(body)
      const localApps = JSON.stringify(body.operationKeys) === JSON.stringify(LOCAL_APPS)
      if (localApps && localAppsReady) {
        return respond({
          candidates: [{
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
            handle: HANDLE,
            operationKeys: LOCAL_APPS,
            readiness: 'ready',
            scopeKind: 'private',
          }],
          explanations: [],
        })
      }
      return respond({
        candidates: [],
        explanations: [{
          readiness: 'unavailable',
          reason: localApps ? 'descriptor_unreviewed' : 'operation_ungranted',
        }],
      })
    }
    if (path === `/api/v1/executors/threads/${THREAD_ID}/executor-runs`) {
      launches.push(body)
      const runId = uuid('d7')
      return respond({
        bindings: LOCAL_APPS.map((operationKey, index) => ({
          bindingId: uuid(`e${index}`),
          capabilityRevision: 3,
          fence: '1',
          operationKey,
          runId,
        })),
        messageId: uuid('f7'),
        runId,
        taskId: uuid('a8'),
      })
    }
    if (signedIn) return shell.respond(route)
    throw new Error(`Unexpected fixture request ${request.method()} ${path}`)
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${ADMIN_URL}/e2e/executor-run-launcher/index.html${repository ? `?repositorySetup=${AGENT_ID}${dm ? '&private=1' : ''}` : ''}`)
  if (dm) await page.locator('[data-testid="no-repository-launch"], [role="dialog"]').first().waitFor({ state: 'attached' })
  else await page.getByRole('dialog').getByText('Run on a computer', { exact: true }).waitFor()
  return { availability, context, errors, launches, page, shell }
}

const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })

  for (const width of [1280, 390]) {
    const { availability, context, errors, launches, page } = await openCase(browser, {
      localAppsReady: true,
      width,
    })
    const capability = page.getByLabel('Computer capability')
    const options = await capability.locator('option').evaluateAll((nodes) => (
      nodes.map((node) => [node.value, node.textContent])
    ))
    assert.deepEqual(options, OPTIONS, 'the launcher offers the eight bundles, local apps last')

    await capability.selectOption('mcp.tools+mcp.call')
    await page.getByText(LOCAL_APPS_DESCRIPTION, { exact: true }).waitFor()
    await page.getByText('Private computer', { exact: true }).waitFor()
    const asked = availability.at(-1)
    assert.deepEqual(asked, { agentId: AGENT_ID, operationKeys: LOCAL_APPS, projectId: PROJECT_ID })

    // The dialog is handed a scope and a handle, and shows the scope. This
    // answer is the runner's own, so the check proves only that the dialog
    // adds nothing; the resolver's own opacity is pinned on the server.
    const dialogText = await page.getByRole('dialog').innerText()
    assert.doesNotMatch(dialogText, /kelpie|ollama|coding-sessions|candidate-/i)
    assert.ok(await page.getByRole('radio').isChecked(), 'the only candidate is preselected')
    await page.screenshot({ fullPage: true, path: resolve(screenshots, `local-apps-${width}.png`) })

    await page.getByRole('button', { name: 'Start computer run', exact: true }).click()
    await page.getByText('Computer run started', { exact: true }).waitFor()
    assert.deepEqual(launches, [{
      agentId: AGENT_ID,
      candidateHandle: HANDLE,
      content: 'Take the tickets one at a time.',
      operationKeys: LOCAL_APPS,
    }], 'the launch posts exactly the local-apps pair under the chosen candidate')
    assert.equal(await page.getByRole('dialog').count(), 0, 'a launch closes the dialog')
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`executor-run-launcher: local apps at ${width}px launched with the pair`)
  }

  for (const width of [1280, 390]) {
    const { availability, context, errors, launches, page } = await openCase(browser, {
      localAppsReady: true, width, repository: true,
    })
    await page.getByText(/reply to the launch message yourself/).waitFor()
    await page.getByText('Private computer', { exact: true }).waitFor()
    assert.deepEqual(availability, [{ agentId: AGENT_ID, operationKeys: LOCAL_APPS, projectId: PROJECT_ID }])
    assert.equal(await page.getByLabel('Computer capability').isDisabled(), true)
    assert.equal(await page.getByLabel('Computer run agent').inputValue(), AGENT_ID)
    assert.equal(launches.length, 0)
    const before = await page.evaluate(() => history.length)
    await page.getByRole('button', { name: 'Start computer run', exact: true }).click()
    assert.equal(await page.getByTestId('reply-root').innerText(), uuid('f7'))
    assert.equal(await page.evaluate(() => history.length), before, 'Back must not reopen repository setup')
    assert.equal(launches[0].content, 'Please wait for my repository setup request in this thread.')
    assert.deepEqual(launches[0].operationKeys, LOCAL_APPS)
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`executor-run-launcher: repository opens the launch reply at ${width}px`)
  }

  const dm = await openCase(browser, { localAppsReady: true, width: 1280, repository: true, dm: true })
  assert.equal(await dm.page.getByRole('dialog').count(), 0, 'A DM URL cannot open repository setup')
  assert.deepEqual(dm.availability, [])
  await dm.context.close()

  // Linked team members launch without an extra financial field in either layout.
  for (const width of [1280, 390]) {
    const { context, errors, launches, page } = await openCase(browser, {
      localAppsReady: true, width, signedIn: true,
    })
    await page.getByLabel('Computer capability').selectOption('mcp.tools+mcp.call')
    assert.equal(await page.getByRole('textbox', { name: 'Credit cap for this run (optional)' }).count(), 0)
    await page.screenshot({ fullPage: true,
      path: resolve(screenshots, `executor-launch-${width}-signed-in.png`) })
    await page.getByRole('button', { name: 'Start computer run', exact: true }).click()
    await page.getByText('Computer run started', { exact: true }).waitFor()
    assert.equal(launches[0]?.creditBudgetIntent, undefined)
    assert.deepEqual(errors, [])
    await context.close()
  }

  // No machine offers the pair: the existing explanation copy, and nothing to
  // start. The explanation is the resolver's reason, never a machine name.
  {
    const { context, errors, launches, page } = await openCase(browser, {
      localAppsReady: false,
      width: 1280,
    })
    await page.getByLabel('Computer capability').selectOption('mcp.tools+mcp.call')
    // The resolver's reason, in words rather than its name.
    await page.getByText('No computer ready: its owner has not approved this on the computer yet.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('radio').count(), 0)
    assert.ok(
      await page.getByRole('button', { name: 'Start computer run', exact: true }).isDisabled(),
      'nothing to start without a candidate',
    )
    await page.screenshot({ fullPage: true, path: resolve(screenshots, 'local-apps-unavailable.png') })
    assert.deepEqual(launches, [])
    assert.deepEqual(errors, [])
    await context.close()
    console.log('executor-run-launcher: no candidate renders the explanation')
  }

  console.log(`Executor run launcher proofs passed; screenshots: ${screenshots}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
