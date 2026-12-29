import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const screenshots = resolve(REPO_ROOT, process.env.LOCAL_OLLAMA_SCREENSHOTS ?? 'e2e/screenshots/local-ollama-agents')
const admin = await startAdmin()
const browser = await launchBrowser()

try {
  await mkdir(screenshots, { recursive: true })
  const context = await browser.newContext({ viewport: { height: 1000, width: 1280 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('requestfailed', (request) => errors.push(`${request.url()}: ${request.failure()?.errorText}`))
  const health = await fetch(ADMIN_URL)
  assert.equal(health.status, 200)
  assert.ok((await health.text()).includes('@vite/client'), 'This fixture must use its source checkout’s HMR server')
  await page.goto(`${ADMIN_URL}/e2e/local-ollama-agents/index.html`)
  try {
    await page.getByRole('heading', { name: 'Local Ollama agents' }).waitFor()
    await page.getByTestId('private-conversation-source').getByText('Using ChatGPT plan', { exact: true }).nth(1).waitFor()
  } catch (error) {
    throw new Error(`Local Ollama fixture did not render: ${errors.join(' | ')}\n${await page.locator('body').innerText()}`, {
      cause: error,
    })
  }

  // A browser has a truthful doorway, not a fake local scan. Every host state
  // describes its actual repair and nothing about GPUs, endpoints or tokens.
  const connections = page.getByTestId('connections')
  for (const expected of [
    'this browser never scans your device',
    'Open your computers',
    'Online — ready for a selected local model.',
    'Offline: open Nessie Desktop or Nessie Computer on this computer.',
    'Unknown — Nessie cannot currently verify this connection.',
  ]) await connections.getByText(expected, { exact: false }).waitFor()
  assert.equal(await connections.getByRole('button', { name: /Find Ollama|Prepare this computer/i }).count(), 0)
  assert.equal(await connections.getByText(/GPU|token|context size/i).count(), 0)
  assert.equal(await connections.getByText('Study computer', { exact: true }).count(), 0)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'connections-friendly-states.png') })
  // How many requests a computer takes at once is folded under Advanced, and still saves when changed.
  const requests = connections.getByLabel('Requests at once', { exact: true })
  assert.equal(await requests.isVisible(), false)
  await connections.getByText('Advanced', { exact: true }).click()
  await requests.selectOption('3')
  await page.waitForFunction(() => window.localOllamaFixtureCalls.some((call) => call.path.endsWith('/capacity')))
  assert.deepEqual((await page.evaluate(() => window.localOllamaFixtureCalls))
    .filter((call) => call.path.endsWith('/capacity')).map((call) => call.body), [{ capacity: 3 }])
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'connections-advanced-requests.png') })

  // Executor detail reuses the same host controls, scoped to its one executor.
  const executor = page.getByTestId('executor-detail')
  // A host is named for its computer; one the reader's computers list does not name keeps its enrolled label.
  await executor.getByText('Paired computer · Offline', { exact: true }).waitFor()
  await executor.getByRole('button', { name: 'Pause local models', exact: true }).click()
  const callsAfterPause = await page.evaluate(() => window.localOllamaFixtureCalls)
  assert.ok(callsAfterPause.some((call) => call.path.endsWith('/hosts/00000000-0000-4000-8000-0000000000e1/pause')))
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'executor-shared-controls.png') })

  // Choosing a model on the person's own computer needs nothing from that
  // computer: Save prepares the exact binding and pins it in one press.
  const designer = page.getByTestId('designer')
  const save = designer.getByRole('button', { name: 'Save agent', exact: true })
  assert.equal(await save.isDisabled(), false)
  assert.equal(await designer.getByRole('button', { name: /Approve|Check executor approval/i }).count(), 0)
  assert.equal(await designer.getByText(/approve|local-inference-confirm|signed approval/i).count(), 0)
  await save.click()
  await designer.getByText('Saved on binding-exact', { exact: true }).waitFor()
  const savedCalls = await page.evaluate(() => window.localOllamaFixtureCalls)
  const prepare = savedCalls.find((call) => call.path.endsWith('/agents/agent-exact/local-inference/prepare'))
  assert.deepEqual(prepare?.body, {
    hostId: '00000000-0000-4000-8000-0000000000e1', manifestDigest: 'b'.repeat(64), modelName: 'gemma4:12b',
  })
  assert.deepEqual(savedCalls.filter((call) => call.method === 'PATCH').at(-1)?.body,
    { localInferenceBindingId: 'binding-exact' })
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'binding-save-direct.png') })

  // On a team agent the picker says whether teammates can use this computer,
  // and the doorway to share it is the computer's own People tab.
  const teamShare = designer.getByTestId('local-model-team-share')
  await teamShare.getByText('Only you can talk to this agent on Paired computer.', { exact: false }).waitFor()
  assert.equal(await teamShare.getByRole('link', { name: 'Share Paired computer', exact: true }).getAttribute('href'),
    '/unlikeotherai/admin/computers/executor-ollama?tab=people')
  await teamShare.screenshot({ path: resolve(screenshots, 'team-share-picker-not-shared.png') })
  await designer.getByRole('button', { name: 'Share the computer with the team', exact: true }).click()
  await teamShare.getByText('Paired computer is shared with everyone in this team', { exact: false }).waitFor()
  assert.equal(await teamShare.getByRole('link').count(), 0)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'team-share-picker-shared.png') })

  // An owner-configured OpenAI-compatible model on the same computer saves the
  // same way, with a fresh binding for its own manifest.
  await designer.getByRole('combobox').fill('Qwen')
  await page.getByRole('option', { name: /Qwen Flash-Next IQ3_S/ }).click()
  assert.equal(await designer.getByText(/approve/i).count(), 0)
  await save.click()
  await designer.getByText('Saved on binding-openai', { exact: true }).waitFor()
  const openAiCalls = await page.evaluate(() => window.localOllamaFixtureCalls)
  assert.deepEqual(openAiCalls.filter((call) => call.path.endsWith('/local-inference/prepare')).at(-1)?.body, {
    hostId: '00000000-0000-4000-8000-0000000000e1', manifestDigest: 'c'.repeat(64),
    modelName: 'qwen3.8-flash-next-gsq-rco-iq3_s',
  })
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'openai-binding-save-direct.png') })

  // A reported context is the provider's own and asks nothing. A model whose
  // computer reports none asks its owner once, then the choice saves with it.
  assert.equal(await designer.getByTestId('local-model-context').count(), 0)
  await designer.getByRole('combobox').fill('Mystery')
  await page.getByRole('option', { name: /Mystery 7B/ }).click()
  const contextField = designer.getByTestId('local-model-context')
  await contextField.getByText('Your computer doesn’t report this model’s context window.', { exact: false }).waitFor()
  const saveContext = contextField.getByRole('button', { name: 'Save context', exact: true })
  assert.equal(await saveContext.isDisabled(), true)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'local-model-context-missing.png') })
  await contextField.getByLabel('Context window (tokens)').fill('16384')
  await saveContext.click()
  await designer.getByTestId('local-model-context-entered')
    .getByText('Context window: 16,384 tokens, entered by you.', { exact: false }).waitFor()
  const contextCalls = (await page.evaluate(() => window.localOllamaFixtureCalls))
    .filter((call) => call.path.endsWith('/model-context'))
  assert.deepEqual(contextCalls, [{ method: 'PUT', body: { modelName: 'mystery:7b', contextTokens: 16_384 },
    path: '/api/v1/inference/local/hosts/00000000-0000-4000-8000-0000000000e1/model-context' }])
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'local-model-context-entered.png') })

  // A ChatGPT selection stays in Your AI plans, names OpenAI cloud processing,
  // and saves only its exact computer binding. No opaque profile appears in UI.
  await designer.getByRole('combobox').fill('GPT-6.1')
  await page.getByText('Your AI plans', { exact: true }).waitFor()
  await page.getByRole('option', { name: /GPT-6.1 Sol/ }).click()
  await designer.getByText('OpenAI processes these requests using your ChatGPT plan.', { exact: false }).waitFor()
  await designer.getByText('Using ChatGPT plan', { exact: true }).waitFor()
  assert.equal(await designer.getByRole('link', { name: 'Manage usage', exact: true }).getAttribute('href'),
    'https://chatgpt.com/settings/usage')
  assert.equal(await designer.getByText(/opaque-profile|Ollama|local models never/i).count(), 0)
  assert.equal(await designer.getByRole('combobox').inputValue(), 'GPT-6.1 Sol')
  assert.equal(await designer.getByRole('link', { name: 'Study computer', exact: true }).getAttribute('href'),
    '/unlikeotherai/admin/computers/executor-chatgpt')
  await save.click()
  await designer.getByText('Saved on binding-chatgpt', { exact: true }).waitFor()
  const personalCalls = await page.evaluate(() => window.localOllamaFixtureCalls)
  assert.deepEqual(personalCalls.filter((call) => call.path.endsWith('/local-inference/prepare')).at(-1)?.body, {
    hostId: '00000000-0000-4000-8000-0000000000f2', manifestDigest: 'd'.repeat(64),
    modelName: 'chatgpt:opaque-profile:gpt-6.1-sol',
  })
  assert.deepEqual(personalCalls.filter((call) => call.method === 'PATCH').at(-1)?.body,
    { localInferenceBindingId: 'binding-chatgpt' })
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'chatgpt-computer-binding-desktop.png') })

  // A saved choice whose original proof was refused says so in the Model
  // field, and Choose again prepares a new binding for the same model.
  await designer.getByRole('button', { name: 'End the saving sign-in', exact: true }).click()
  const reselect = designer.getByTestId('local-model-reselect')
  await reselect.getByText('The agent can’t answer on this model until you choose it again.', { exact: true }).waitFor()
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'local-model-choose-again-desktop.png') })
  const preparesBefore = (await page.evaluate(() => window.localOllamaFixtureCalls))
    .filter((call) => call.path.endsWith('/local-inference/prepare')).length
  await reselect.getByRole('button', { name: 'Choose again', exact: true }).click()
  await designer.getByText('Saved on binding-chatgpt', { exact: true }).waitFor()
  assert.equal(await designer.getByTestId('local-model-reselect').count(), 0)
  const reselectCalls = await page.evaluate(() => window.localOllamaFixtureCalls)
  const prepares = reselectCalls.filter((call) => call.path.endsWith('/local-inference/prepare'))
  assert.equal(prepares.length, preparesBefore + 1)
  assert.deepEqual(prepares.at(-1)?.body, {
    hostId: '00000000-0000-4000-8000-0000000000f2', manifestDigest: 'd'.repeat(64),
    modelName: 'chatgpt:opaque-profile:gpt-6.1-sol',
  })

  const personalComputer = page.getByTestId('personal-computer')
  await personalComputer.getByText('Study computer · Online', { exact: true }).waitFor()
  assert.equal(await personalComputer.getByRole('button', { name: 'Pause ChatGPT', exact: true }).count(), 1)
  await personalComputer.getByText('ChatGPT ready', { exact: true }).waitFor()
  await personalComputer.getByRole('button', { name: 'Pause ChatGPT', exact: true }).click()
  await personalComputer.getByRole('button', { name: 'Resume ChatGPT', exact: true }).waitFor()
  await personalComputer.getByRole('button', { name: 'Resume ChatGPT', exact: true }).click()
  await personalComputer.getByRole('button', { name: 'Pause ChatGPT', exact: true }).waitFor()
  const cloudActions = await page.evaluate(() => window.localOllamaFixtureCalls.filter(call =>
    /hosts\/00000000-0000-4000-8000-0000000000f2\/(pause|resume)$/.test(call.path)))
  assert.deepEqual(cloudActions.map(call => call.path.split('/').at(-1)), ['pause', 'resume'])
  assert.equal(await personalComputer.getByText(/Ollama|local model/i).count(), 0)
  const conversationSource = page.getByTestId('private-conversation-source')
  await conversationSource.getByText('Using ChatGPT plan', { exact: true }).first().waitFor()
  assert.equal(await conversationSource.getByText('Using ChatGPT plan', { exact: true }).count(), 2)
  assert.equal(await conversationSource.getByText(/shared-paid-model|openrouter|opaque-profile/).count(), 0)
  assert.equal(await conversationSource.getByRole('link', { name: 'Study computer', exact: true }).count(), 2)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'chatgpt-source-controls-desktop.png') })

  // Availability is server-derived, distinct from human presence, and uses
  // the same component in the list and the agent detail.
  await page.getByTestId('agent-list').getByText('Local model online').waitFor()
  await page.getByTestId('agent-list').getByText('Local model offline').waitFor()
  await page.getByTestId('agent-list').getByText('ChatGPT ready').first().waitFor()
  assert.equal(await page.getByTestId('agent-list').getByText('ChatGPT ready').count(), 2)
  assert.equal(await page.getByTestId('shared-pa').locator('[data-local-model-state]').count(), 0)
  const reads = await page.evaluate(() => window.localOllamaFixtureCalls
    .filter(call => call.path.endsWith('/availability')).map(call => call.path.split('/')[4]))
  assert.ok(reads.includes('00000000-0000-4000-8000-0000000000a4'), 'resolve the private PA')
  assert.ok(reads.includes('00000000-0000-4000-8000-0000000000a5'), 'resolve the private Agent Designer')
  assert.ok(!reads.includes('00000000-0000-4000-8000-0000000000a6'), 'skip the cloud-only built-in')
  await page.getByTestId('agent-detail').getByText('Local model availability unknown').waitFor()
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'agent-presence-states.png') })

  // The real chat header and Channels menu share authoritative model readiness.
  // Cached green cannot survive authority failure or the server's expiry.
  const surfaces = page.getByTestId('availability-surfaces')
  const markers = surfaces.locator('[data-local-model-state]:visible')
  const assertMarkers = async (state) => {
    await page.waitForFunction(({ state }) => {
      const dots = [...document.querySelectorAll('[data-testid="availability-surfaces"] [data-local-model-state]')]
        .filter(dot => dot.getBoundingClientRect().width > 0)
      return dots.length === 2 && dots.every(dot => dot.getAttribute('data-local-model-state') === state)
    }, { state })
    assert.equal(await markers.count(), 2)
  }
  const assertAvatarBadge = async () => {
    const position = await page.getByTestId('local-channels-menu').locator('[data-local-model-state]')
      .evaluate(marker => {
        const avatar = marker.closest('.sidebar-menu-lead')?.querySelector('[aria-hidden="true"]')
        if (!avatar) return null
        const picture = avatar.getBoundingClientRect()
        const dot = marker.getBoundingClientRect()
        return { bottom: dot.bottom - picture.bottom, right: dot.right - picture.right }
      })
    assert.ok(position, 'local readiness belongs to the avatar, outside the agent label')
    assert.ok(Math.abs(position.bottom - 1) < 0.5, 'the dot sits at the avatar bottom')
    assert.ok(Math.abs(position.right - 1) < 0.5, 'the dot sits at the avatar right')
  }
  await assertMarkers('online')
  await assertAvatarBadge()
  await surfaces.getByRole('heading', { name: 'Maxis', exact: true }).waitFor()
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'local-model-online-header-and-menu.png') })
  await surfaces.getByRole('button', { name: 'Set model offline', exact: true }).click()
  await assertMarkers('offline')
  await assertAvatarBadge()
  const redColors = await markers.locator('span[aria-hidden]').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundColor))
  assert.equal(new Set(redColors).size, 1)
  assert.notEqual(redColors[0], 'rgba(0, 0, 0, 0)')
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'local-model-offline-header-and-menu.png') })
  for (const mode of ['unknown', 'expired', 'unavailable']) {
    await surfaces.getByRole('button', { name: `Set model ${mode}`, exact: true }).click()
    await assertMarkers('unknown')
  }
  await surfaces.getByRole('button', { name: 'Set model reselect', exact: true }).click()
  await assertMarkers('offline')
  await surfaces.getByText('Local model needs choosing again', { exact: true }).first().waitFor({ state: 'attached' })
  await page.getByTestId('agent-list').getByText('Local model needs choosing again').first().waitFor()
  await page.getByTestId('agent-list').getByText('ChatGPT needs choosing again').first().waitFor()
  // Repair opens About, where Model now lives. Earlier refusal messages still link to the retired Settings tab.
  const paRow = page.getByTestId('agent-list').locator('p', { hasText: 'Private PA choice' })
  const agentPage = '/admin/agents/00000000-0000-4000-8000-0000000000a4'
  assert.equal(await paRow.getByRole('link', { name: 'Repair', exact: true }).getAttribute('href'),
    `/unlikeotherai${agentPage}`)

  // Both links must keep the team path and the refusal must open in the same tab.
  const pa = page.getByTestId('pa-conversation')
  const settings = `${agentPage}?tab=settings`
  const headerRepair = pa.getByRole('link', { name: 'Repair', exact: true })
  assert.equal(await headerRepair.getAttribute('href'), `/unlikeotherai${agentPage}`)
  const refusalLink = pa.getByTestId('pa-refusal').getByRole('link', { name: 'Settings → Model', exact: true })
  assert.equal(await refusalLink.getAttribute('href'), `/unlikeotherai${settings}`)
  assert.equal(await refusalLink.getAttribute('target'), null)
  await pa.screenshot({ path: resolve(screenshots, 'pa-conversation-repair-doorways.png') })
  await refusalLink.click()
  await pa.getByTestId('router-location').getByText(settings, { exact: true }).waitFor()
  assert.equal(context.pages().length, 1)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'local-model-needs-choosing-again.png') })
  await surfaces.getByRole('button', { name: 'Set model short-lived', exact: true }).click()
  await assertMarkers('online')
  await assertMarkers('unknown')
  await surfaces.getByRole('button', { name: 'Set model online', exact: true }).click()
  await assertMarkers('online')

  // A teammate is told where a shared computer runs the model, when it is not
  // shared with them, and when its one slot is busy.
  const agentList = page.getByTestId('agent-list')
  await surfaces.getByRole('button', { name: 'Set model shared', exact: true }).click()
  await assertMarkers('online')
  await agentList.getByText('Runs on Maxis, shared with your team').first().waitFor()
  assert.equal(await surfaces.locator('[title="Runs on Maxis, shared with your team"]').count() > 0, true)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'teammate-shared-computer.png') })
  await surfaces.getByRole('button', { name: 'Set model busy', exact: true }).click()
  await assertMarkers('online')
  await agentList.getByText('Local model busy — new messages wait their turn').first().waitFor()
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'teammate-shared-computer-busy.png') })
  await surfaces.getByRole('button', { name: 'Set model not-shared', exact: true }).click()
  await assertMarkers('offline')
  await agentList.getByText('Local model not shared with your team').first().waitFor()
  assert.equal(await agentList.locator('p', { hasText: 'Online local agent' }).getByRole('link', { name: 'Repair' }).count(), 0)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'teammate-computer-not-shared.png') })
  await surfaces.getByRole('button', { name: 'Set model online', exact: true }).click()
  await assertMarkers('online')

  // An administrator may enable the team, while the more specific user view
  // correctly names the inherited lock and has no writable raw-key control.
  const policy = page.getByTestId('policy')
  const teamSwitch = policy.getByTestId('local-inference-policy-team').getByRole('switch', { name: /^(Enable|Disable) local Ollama for this team$/ })
  await teamSwitch.click()
  assert.equal(await teamSwitch.getAttribute('aria-checked'), 'true')
  const writes = await page.evaluate(() => window.localOllamaFixtureCalls)
  assert.ok(writes.some((call) => call.method === 'PUT' && call.path.endsWith('/inference.localAgents.enabled')))
  await policy.getByText('This is set at the team level and cannot be changed here.').waitFor()
  const inherited = policy.getByTestId('local-inference-policy-user')
  assert.equal(await inherited.locator('[inert] [role="switch"]').isDisabled(), true)
  assert.equal(await policy.getByText(/raw key|host inventory|team offer/i).count(), 0)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'team-policy-and-user-lock.png') })

  // Narrow rendering must preserve the browser's honest doorway and keyboard
  // reachability instead of hiding the repair beneath horizontal overflow.
  await page.setViewportSize({ height: 844, width: 390 })
  await assertMarkers('online')
  await page.getByRole('link', { name: 'Open your computers', exact: true }).focus()
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Open your computers')
  await designer.getByRole('combobox').focus()
  await designer.getByRole('combobox').press('ArrowDown')
  await page.getByRole('option', { name: /GPT-6.1 Sol/ }).waitFor()
  await page.getByRole('listbox').evaluate(async (panel) => {
    await Promise.all(panel.getAnimations().map((animation) => animation.finished))
  })
  assert.equal(await page.getByRole('listbox').evaluate((panel) => getComputedStyle(panel).opacity), '1')
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'chatgpt-computer-picker-phone.png') })
  await designer.getByRole('combobox').press('Escape')
  await designer.getByRole('link', { name: 'Manage usage', exact: true }).focus()
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'Manage usage')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.screenshot({ fullPage: true, path: resolve(screenshots, 'phone-doorways-and-policy.png') })

  // The same weights on another computer require their own window. A refusal
  // can be corrected here, without taking the draft or error to that computer.
  await page.goto(`${ADMIN_URL}/e2e/local-ollama-agents/index.html?context=manual`)
  const pick = async (name) => {
    await designer.getByRole('combobox').fill(name)
    await page.getByRole('option', { name: new RegExp(name) }).click()
  }
  await pick('Mystery')
  const windowInput = contextField.getByLabel('Context window (tokens)')
  await windowInput.fill('1000001')
  assert.equal(await saveContext.isDisabled(), true)
  await windowInput.fill('8192')
  await windowInput.press('Enter')
  await contextField.locator('input:disabled').waitFor()
  assert.equal(await saveContext.isDisabled(), true)
  await designer.getByRole('button', { name: 'Refuse context save' }).click()
  await contextField.getByRole('alert').waitFor()
  assert.equal(await windowInput.inputValue(), '8192')
  await windowInput.fill('16384')
  await contextField.getByRole('alert').waitFor({ state: 'detached' })
  await pick('Studio')
  assert.equal(await windowInput.inputValue(), '')
  await windowInput.fill('32768')
  await saveContext.click()
  await contextField.locator('input:disabled').waitFor()
  await designer.getByRole('button', { name: 'Finish context save' }).click()
  await designer.getByTestId('local-model-context-entered').getByText(/32,768/).waitFor()
  const attempts = (await page.evaluate(() => window.localOllamaFixtureCalls))
    .filter(call => call.path.endsWith('/model-context'))
  assert.deepEqual(attempts.map(call => call.body.contextTokens), [8192, 32768])
  assert.notEqual(attempts[0].path, attempts[1].path)
  assert.deepEqual(errors, [], errors.join(' | '))
  await context.close()
  console.log(`Local Ollama browser proofs passed: ${screenshots}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
