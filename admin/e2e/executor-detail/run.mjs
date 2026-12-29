import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { clickTab, selectedTab } from '../navigation/lib/page.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import {
  createComputerAnswers, executorId, holdingTicket, invitedId, policyId, projectId, sessionId, standing, triggerId,
} from './answers.mjs'

// Computer tabs stay in the strip on phones, too.
const SECTIONS = 'Computer sections'
const SOURCE = 'Session source'
const EMPTY_SOURCE = 'No sessions have been reported for this source.'
const generalWidths = process.argv.includes('--identity-only') ? [] : [1280, 390]

const output = resolve(process.env.NESSIE_FORMS_ARTIFACTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/executor-detail'))

const openContext = async (browser, width, options) => {
  const { answer, state } = createComputerAnswers(options)
  const context = await browser.newContext({
    locale: 'en-GB', hasTouch: width === 390, viewport: { width, height: 900 },
  })
  await context.route('**/api/**', async (route) => {
    const request = route.request()
    return route.fulfill(answer(request.url(), request.method(), request.postData() ? request.postDataJSON() : null))
  })
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(120_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  return { context, errors, page, state }
}

const standingRowOf = (section, name) => section.getByRole('row').filter({ hasText: name })

await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
try {
  const served = await fetch(ADMIN_URL).then((r) => r.text())
  if (process.env.NAV_E2E_ADMIN_MODE !== 'preview') assert.ok(served.includes('@vite/client'))
  await mkdir(output, { recursive: true })
  for (const width of generalWidths) {
    const { context, errors, page, state } = await openContext(browser, width)
    const { unexpected } = state
    // The manual sample must work without any help from the routed API.
    const escaped = []
    const recordApi = request => {
      if (new URL(request.url()).pathname.startsWith('/api/')) escaped.push(request.method() + ' ' + request.url())
    }
    page.on('request', recordApi)
    await page.goto(`${ADMIN_URL}/e2e/executor-detail/index.html?sample=1`)
    await page.getByRole('heading', { name: 'Set on Studio Mac' }).waitFor()
    await clickTab(page, SECTIONS, 'People')
    await page.getByRole('switch', { name: 'Everyone in Product can use Studio Mac' }).waitFor()
    await clickTab(page, SECTIONS, 'Sessions')
    await page.getByRole('button', { name: 'Close Fix the login redirect' }).waitFor()
    const catalog = page.locator(`[data-session-catalog="${executorId}"]`)
    const reported = catalog.getByText('Fix the login redirect', { exact: true })
    const emptySource = catalog.getByText(EMPTY_SOURCE, { exact: true })
    await reported.waitFor()
    for (const source of ['T3', 'Codex']) {
      await clickTab(page, SOURCE, source)
      await emptySource.waitFor()
      assert.equal(await reported.count(), 0)
      assert.equal(await catalog.getByRole('switch', { name: 'Show T3 sessions', exact: true }).count(), 0)
      await clickTab(page, SOURCE, source === 'T3' ? 'Claude' : 'All')
      await reported.waitFor()
      assert.equal(await emptySource.count(), 0)
    }
    page.off('request', recordApi)
    assert.deepEqual(escaped, [])
    await page.goto(`${ADMIN_URL}/e2e/executor-detail/index.html`)
    await page.getByRole('heading', { name: 'Studio Mac', exact: true }).waitFor()
    // The page opens on Overview: the status in words and what the owner allowed on the machine.
    await page.getByRole('heading', { name: 'Set on Studio Mac' }).waitFor()
    assert.equal(await selectedTab(page, SECTIONS), 'Overview', 'a computer opens on its Overview')
    const body = await page.locator('main').innerText()
    assert.match(body, /Folders agents may read[\s\S]*projects/)
    assert.match(body, /Programs agents may run[\s\S]*git\s*·\s*node/)
    assert.doesNotMatch(body, /old-folder|_/, 'only the report in force, and no status or operation by its name')
    // Its local apps' own status is on Overview too, beside what is allowed there.
    assert.match(body, /Local apps[\s\S]*Install Kelpie on this computer to use it\./i)
    await page.screenshot({ animations: 'disabled', path: resolve(output, `overview-${width}.png`) })

    // Rename: the name everyone sees in Nessie, written by someone who manages it,
    // where it stands — press the name, type, Enter. Escape puts it back unsent.
    const title = (name) => page.getByRole('heading', { level: 1, name, exact: true })
    const field = page.getByRole('textbox', { name: 'Rename computer', exact: true })
    await title('Studio Mac').getByRole('button').click()
    await field.fill('Not this')
    await field.press('Escape')
    await title('Studio Mac').waitFor()
    assert.deepEqual(state.renamed, [], 'Escape sent a rename')
    await title('Studio Mac').getByRole('button').click()
    await field.fill('Studio Mac mini')
    await page.screenshot({ animations: 'disabled', path: resolve(output, `rename-${width}.png`) })
    await field.press('Enter')
    await title('Studio Mac mini').waitFor()
    await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    assert.deepEqual(state.renamed, ['Studio Mac mini'])
    state.label = 'Studio Mac'
    await title('Studio Mac mini').getByRole('button').click()
    await field.fill('Studio Mac')
    await field.blur()
    await title('Studio Mac').waitFor()

    // Local AI models: the shared host controls, reached from Overview.
    await page.getByRole('button', { name: 'Turn them off or on' }).click()
    const models = page.getByRole('dialog', { name: 'AI models on this computer', exact: true })
    await models.getByRole('button', { name: 'Disconnect local models' }).click()
    await page.getByRole('dialog', { name: 'Disconnect local models?' }).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(await models.isVisible(), true, 'Nested confirmation closes before its owning modal')
    await page.keyboard.press('Escape')
    await models.waitFor({ state: 'detached' })

    await clickTab(page, SECTIONS, 'Agents')
    const allowScout = page.getByRole('switch', { name: 'Let Scout use Studio Mac' })
    try { await allowScout.waitFor() }
    catch (error) { console.error(await page.locator('body').innerText(), errors, unexpected); throw error }
    assert.equal(await allowScout.isChecked(), false)
    await allowScout.click()
    await page.waitForFunction(() => document.querySelector('[role="switch"][aria-checked="true"]'))
    assert.deepEqual(state.grants, [true], 'the switch writes the one grant for this computer')
    assert.equal(await page.getByRole('dialog').count(), 0)
    await page.screenshot({ animations: 'disabled', path: resolve(output, `agents-${width}.png`) })

    await clickTab(page, SECTIONS, 'People')
    const everyone = page.getByRole('switch', { name: 'Everyone in Product can use Studio Mac' })
    await everyone.waitFor()
    assert.equal(await page.getByRole('button', { name: 'Review changes', exact: true }).count(), 0)
    await page.getByLabel('Add people').fill('Sam')
    await page.getByLabel('Add people').press('Enter')
    await page.getByLabel('Access', { exact: true }).selectOption('admin')
    await page.getByRole('button', { name: 'Add person', exact: true }).click()
    await page.getByLabel('Access for Sam').waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
    await page.getByLabel('Add a project').selectOption(projectId)
    await page.getByRole('button', { name: 'Add project', exact: true }).click()
    await page.getByRole('button', { name: 'Remove', exact: true }).nth(1).waitFor()
    await everyone.click()
    await page.waitForFunction(() => [...document.querySelectorAll('[role="switch"]')]
      .some((element) => element.getAttribute('aria-checked') === 'true'))
    assert.deepEqual(state.sharing, [
      { kind: 'person', userId: invitedId, role: 'admin' },
      { kind: 'project', projectId, enabled: true }, { kind: 'team', enabled: true },
    ])
    await page.screenshot({ animations: 'disabled', path: resolve(output, `people-${width}.png`) })

    // Sessions: the one open on the machine, with Close for the person who connected it.
    await clickTab(page, SECTIONS, 'Sessions')
    const running = page.locator(`[data-session-catalog="${executorId}"]`)
    await running.getByText('Fix the login redirect', { exact: true }).waitFor()
    assert.match(await running.innerText(), /Claude · Yours[\s\S]*Working/)
    await running.getByRole('button', { name: 'Close Fix the login redirect' }).click()
    await running.getByText('Closing…').waitFor()
    assert.deepEqual(state.closed, [{ ownerKey: `sha256:${'c'.repeat(64)}`, sessionId }])
    await page.screenshot({ animations: 'disabled', path: resolve(output, `sessions-${width}.png`) })

    await clickTab(page, SECTIONS, 'Activity')
    const conversation = page.getByRole('link', { name: 'Open the conversation' })
    await conversation.waitFor()
    const bounds = await conversation.boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width, 'Conversation stays visible on phone')
    assert.equal(await page.getByRole('button', { name: /revocation/i }).count(), 0)
    await page.screenshot({ animations: 'disabled', path: resolve(output, `activity-${width}.png`) })

    // Standing access: each trigger whose work runs here, who set it up, its state and End.
    const standingSection = page.getByRole('region', { name: 'Standing access' })
    await standingSection.getByRole('heading', { name: 'Standing access' }).waitFor()
    await standingSection.getByText('To have an agent work tickets here, switch it on under Agents.', { exact: false }).waitFor()
    const live = standingRowOf(standingSection, 'Pick up tickets')
    await live.waitFor()
    assert.match(await live.innerText(),
      new RegExp('Pick up tickets[\\s\\S]*set up by Ondrej[\\s\\S]*CTO[\\s\\S]*Live[\\s\\S]*'
        + 'NES-140 Fix login redirect[\\s\\S]*holds this machine, working'))
    assert.equal(await standingSection.getByRole('link', { name: 'Pick up tickets' }).getAttribute('href'),
      `/admin/automations/triggers/${triggerId(1)}`, 'the trigger links to its own screen')
    // Which ticket holds the machine (T5), linked to the ticket on its board.
    assert.equal(
      await standingSection.getByRole('link', { name: 'NES-140 Fix login redirect' }).first().getAttribute('href'),
      `/projects/${holdingTicket.projectId}/board?task=${holdingTicket.taskId}`,
    )
    assert.match(await standingRowOf(standingSection, 'Fix reported bugs').innerText(),
      /set up by Alex[\s\S]*Suspended[\s\S]*The trigger was edited, so nothing runs here under it\./)
    assert.match(await standingRowOf(standingSection, 'Write release notes').innerText(),
      /Never confirmed[\s\S]*Alex never confirmed it, so nothing runs here under it\.[\s\S]*No tickets working here/)
    assert.equal(await standingSection.getByRole('button', { name: /^End standing access for / }).count(), 3)
    const endLive = standingSection.getByRole('button', { name: 'End standing access for Pick up tickets' })
    await standingSection.scrollIntoViewIfNeeded()
    await page.screenshot({ animations: 'disabled', path: resolve(output, `standing-access-${width}.png`) })
    const endBounds = await endLive.boundingBox()
    assert.ok(endBounds && endBounds.x >= 0 && endBounds.x + endBounds.width <= width, `End stays on screen: ${JSON.stringify(endBounds)}`)

    await endLive.click()
    const confirm = page.getByRole('dialog', { name: 'End standing access for “Pick up tickets”?' })
    await confirm.waitFor()
    const confirmText = await confirm.innerText()
    assert.match(confirmText,
      /Ending this access cancels the tickets still working or waiting under “Pick up tickets” and closes their coding sessions/)
    assert.match(confirmText, /It cannot be set up again/)
    assert.deepEqual(state.ended, [], 'opening the confirmation ends nothing')
    await page.screenshot({ animations: 'disabled', path: resolve(output, `standing-access-end-${width}.png`) })
    await confirm.getByRole('button', { name: 'End standing access', exact: true }).click()
    await confirm.waitFor({ state: 'detached' })
    assert.deepEqual(state.ended, [policyId(1)], 'End posts that policy’s end, and only that one')
    await live.waitFor({ state: 'detached' })
    assert.equal(await standingSection.getByRole('button', { name: /^End standing access for / }).count(), 2)
    await standingSection.scrollIntoViewIfNeeded()
    await page.screenshot({ animations: 'disabled', path: resolve(output, `standing-access-ended-${width}.png`) })

    // The lifecycle is the header's menu; Disconnect is prepared, then confirmed in its own dialog.
    await page.getByRole('button', { name: 'Turn off or remove' }).click()
    await page.getByRole('menuitem', { name: 'Disconnect' }).click()
    await page.getByRole('dialog').waitFor()
    assert.deepEqual(state.prepared, { action: 'revoke', kind: 'lifecycle' })
    await page.screenshot({ animations: 'disabled', path: resolve(output, `disconnect-${width}.png`) })
    await page.keyboard.press('Escape')
    await page.goto(`${ADMIN_URL}/e2e/executor-detail/index.html?project=1`)
    await page.getByRole('row').filter({ hasText: 'Studio Mac' }).waitFor()
    await page.screenshot({ animations: 'disabled', path: resolve(output, `project-${width}.png`) })
    await page.getByRole('row').filter({ hasText: 'Studio Mac' }).click()
    await page.getByRole('heading', { name: 'Studio Mac', exact: true }).waitFor()
    assert.deepEqual(errors, [])
    assert.deepEqual(unexpected, [])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'No page overflow')
    await context.close()
  }

  // A failed T3 read, even after an empty response, needs Retry. The
  // independent Claude session must remain available in All.
  for (const width of generalWidths) {
    for (const readFailure of ['t3', 't3-refresh']) {
      const { context, errors, page, state } = await openContext(browser, width, { readFailure })
      await page.goto(`${ADMIN_URL}/e2e/executor-detail/index.html?readFailure=${readFailure}`)
      await clickTab(page, SECTIONS, 'Sessions')
      const catalog = page.locator(`[data-session-catalog="${executorId}"]`)
      const empty = catalog.getByText(EMPTY_SOURCE, { exact: true })
      const failed = catalog.getByRole('alert').filter({ hasText: 'Could not load sessions.' })
      await catalog.getByText('Fix the login redirect', { exact: true }).waitFor()
      if (readFailure === 't3-refresh') {
        await clickTab(page, SOURCE, 'Codex')
        await empty.waitFor()
      } else await failed.waitFor()
      await clickTab(page, SOURCE, 'T3')
      await failed.waitFor()
      await empty.waitFor({ state: 'detached' })
      const before = state.reads.t3
      assert.equal(before, readFailure === 't3' ? 1 : 2)
      await failed.getByRole('button', { name: 'Retry', exact: true }).click()
      await empty.waitFor()
      assert.equal(state.reads.t3, before + 1)
      assert.equal(await failed.count(), 0)
      assert.deepEqual(state.closed, [])
      assert.deepEqual(state.unexpected, [])
      assert.deepEqual(errors, [])
      await context.close()
    }
  }

  // Each management list recovers on its own. A refused refresh must not
  // leave the old switch active or resend the successful change on Retry.
  for (const width of generalWidths) {
    for (const list of ['agents', 'sharing']) {
      for (const refresh of [false, true]) {
        const readFailure = refresh ? list + '-refresh' : list
        const { context, errors, page, state } = await openContext(browser, width, { readFailure })
        const agents = list === 'agents'
        const tab = agents ? 'Agents' : 'People'
        const label = agents ? 'Let Scout use Studio Mac' : 'Everyone in Product can use Studio Mac'
        const toggle = page.getByRole('switch', { name: label })
        const failure = page.getByText(agents ? 'Could not load agent access.' : 'Could not load sharing settings.')
        await page.goto(`${ADMIN_URL}/e2e/executor-detail/index.html`)
        if (!refresh) {
          await failure.waitFor()
          await page.getByRole('heading', { name: 'Set on Studio Mac' }).waitFor()
          if (agents) assert.doesNotMatch(await page.locator('main').innerText(), /none yet/)
        }
        await clickTab(page, SECTIONS, tab)
        if (refresh) await toggle.click()
        await failure.waitFor()
        assert.equal(await toggle.count(), 0)
        const reads = state.reads[list]
        await page.getByRole('button', { name: 'Retry', exact: true }).click()
        await toggle.waitFor()
        assert.equal(await toggle.isChecked(), refresh)
        assert.equal(state.reads[list], reads + 1)
        assert.deepEqual(state.grants, agents && refresh ? [true] : [])
        assert.deepEqual(state.sharing, !agents && refresh ? [{ kind: 'team', enabled: true }] : [])
        assert.deepEqual(state.unexpected, [])
        assert.deepEqual(errors, [])
        await context.close()
      }
    }

    // Prime the owner-only report, then re-enter the same Sessions tab as a reader.
    const { context, errors, page, state } = await openContext(browser, width, { readFailure: 'access' })
    await page.goto(`${ADMIN_URL}/e2e/executor-detail/index.html`)
    await clickTab(page, SECTIONS, 'Sessions')
    const close = page.getByRole('button', { name: 'Close Fix the login redirect' })
    await close.waitFor()
    await clickTab(page, SECTIONS, 'People')
    await page.getByRole('switch', { name: 'Everyone in Product can use Studio Mac' }).click()
    await page.getByText('This computer could not be loaded.').waitFor()
    assert.equal(await page.getByRole('button', { name: 'Turn off or remove' }).count(), 0)
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.getByText('Only its administrators can see and change who may use it.').waitFor()
    assert.equal(await page.getByRole('switch').count(), 0)
    await clickTab(page, SECTIONS, 'Sessions')
    await page.locator(`[data-session-catalog="${executorId}"]`).getByText('Fix the login redirect').waitFor()
    assert.equal(await close.count(), 0)
    assert.deepEqual(state.sharing, [{ kind: 'team', enabled: true }])
    assert.deepEqual(state.closed, [])
    assert.deepEqual(state.unexpected, [])
    assert.deepEqual(errors, [])
    await context.close()
  }

  // A private machine no trigger's work runs on says so, in the same place.
  for (const width of generalWidths) {
    const { context, errors, page, state } = await openContext(browser, width, { policies: [] })
    await page.goto(`${ADMIN_URL}/e2e/executor-detail/index.html`)
    await page.getByRole('heading', { name: 'Studio Mac', exact: true }).waitFor()
    await clickTab(page, SECTIONS, 'Activity')
    const standingSection = page.getByRole('region', { name: 'Standing access' })
    const empty = standingSection.getByText('No trigger’s work runs on this machine.')
    await empty.waitFor()
    assert.equal(await standingSection.getByRole('button', { name: /^End / }).count(), 0)
    await standingSection.scrollIntoViewIfNeeded()
    await page.screenshot({ animations: 'disabled', path: resolve(output, `standing-access-empty-${width}.png`) })
    assert.deepEqual(errors, [])
    assert.deepEqual(state.unexpected, [])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'No page overflow')
    await context.close()
  }
  // A missing current UOA profile is explicit; no blank or stale author attribution.
  for (const width of [1280, 390]) {
    const { context, errors, page, state } = await openContext(browser, width, {
      policies: standing.map(policy => ({ ...policy, authorName: null })),
    })
    await page.goto(`${ADMIN_URL}/e2e/executor-detail/index.html`)
    await page.getByRole('heading', { name: 'Studio Mac', exact: true }).waitFor()
    await clickTab(page, SECTIONS, 'Activity')
    const section = page.getByRole('region', { name: 'Standing access' })
    await section.getByText('set up by Unknown user', { exact: true }).first().waitFor()
    assert.doesNotMatch(await section.innerText(), /set up by (?:Alex|Ondrej|null)/)
    await section.scrollIntoViewIfNeeded()
    await page.screenshot({ animations: 'disabled', path: resolve(output, `standing-author-unavailable-${width}.png`) })
    assert.deepEqual(errors, [])
    assert.deepEqual(state.unexpected, [])
    await context.close()
  }
  console.log(`Executor detail flows passed; screenshots: ${output}`)
} finally { await browser.close(); await stopProcess(admin) }
