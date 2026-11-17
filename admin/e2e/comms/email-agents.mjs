#!/usr/bin/env node
// The existing Clients controls must tell the truth about each provider's sending policy.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { startAdmin, adminUrl } from '../connected-mail/servers.mjs'
import { createHarness, assert } from './meta-harness.mjs'
import { metaIds } from './meta-fixtures.mjs'
import { createEmailAddressFixtures } from '../email-addresses/fixtures.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-email', 'screenshots')
const values = (picker) => picker.locator('option').evaluateAll((options) => options.map((option) => option.value))
const same = (actual, expected, message) => assert(JSON.stringify(actual) === JSON.stringify(expected), message)

const checkPolicy = async (h) => {
  const { page, fixture, context } = h
  const endpointId = fixture.ids.endpoint
  const candidates = [{ agentId: metaIds.juno, name: 'Support', visibility: 'team' }]
  let agents = []
  let provider = 'email'
  const writes = []
  const json = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data }) })
  await context.route('**/api/comms/endpoints', (route, request) => fixture.respond({
    fulfill: (options) => {
      const body = JSON.parse(options.body)
      body.data.endpoints = body.data.endpoints.map((endpoint) => endpoint.id === endpointId
        ? { ...endpoint, provider, address: provider === 'sms' ? '+420720123456' : endpoint.address } : endpoint)
      return route.fulfill({ ...options, body: JSON.stringify(body) })
    },
  }, request))
  await context.route(`**/api/comms/endpoints/${endpointId}/**`, (route, request) => {
    const rest = new URL(request.url()).pathname.split(`${endpointId}/`)[1]
    if (rest === 'agents') return json(route, { agents: agents.map(agent => ({ ...agent,
      questionChannelId: agent.questionChannelId ?? null, questionToolPolicy: 'disabled',
      questionChannels: [{ id: metaIds.room, label: 'Book questions', project: 'Book catalogue' }],
    })), roomChannelId: null })
    if (rest === 'agent-candidates') return json(route, { agents: candidates.filter((candidate) =>
      !agents.some((agent) => agent.agentId === candidate.agentId)) })
    if (rest?.startsWith('agents/') && request.method() === 'PUT') {
      const agentId = rest.split('/')[1]
      const { mode, questionChannelId } = request.postDataJSON()
      writes.push({ agentId, mode, provider })
      const held = agents.find((agent) => agent.agentId === agentId)
        ?? candidates.find((agent) => agent.agentId === agentId)
      assert(held, 'the selected agent must exist')
      agents = [...agents.filter((agent) => agent.agentId !== agentId), { ...held, mode, authorized: true,
        questionChannelId: questionChannelId ?? held.questionChannelId ?? null }]
      return json(route, { agentId, mode })
    }
    return fixture.respond(route, request)
  })
  fixture.setEmailAgentManagement(true)
  await h.goto('/comms/accounts')
  await page.getByText('support@example.com', { exact: true }).click()
  await page.waitForURL(`**/comms/accounts/${endpointId}`)
  const section = page.getByRole('region', { name: 'Agents', exact: true })
  const addMode = section.getByRole('combobox', { name: 'Role for the new agent' })
  await addMode.waitFor()
  same(await values(addMode), ['on_request', 'draft'], 'email offered autonomous sending')
  await section.getByText('Agents prepare replies for Support. Review proposed emails and send them yourself.').waitFor()
  await section.getByRole('combobox', { name: 'Choose an agent' }).selectOption(metaIds.juno)
  await addMode.selectOption('draft')
  await section.getByRole('button', { name: 'Add agent' }).click()
  const supportMode = section.getByRole('combobox', { name: 'Role for Support' })
  await supportMode.waitFor()
  same(writes, [{ agentId: metaIds.juno, mode: 'draft', provider: 'email' }], 'email enrollment did not save Draft')
  await h.shot('email-policy', 'new-draft', { scrollTo: section })
  const questionTarget = section.getByRole('combobox', { name: 'Ask colleagues in · Support' })
  assert(await questionTarget.inputValue() === '', 'questions are off until explicitly configured')
  await section.getByText('Colleagues can share an answer for the named customer. Sharing authorizes the agent '
    + 'to reply using that answer without another Send.', { exact: true }).waitFor()
  assert(await section.getByRole('link', { name: 'Agent tools', exact: true }).getAttribute('href')
    === `/admin/agents/${metaIds.juno}?tab=access`, 'disabled asking uses the existing Tools doorway')
  const targetResponse = page.waitForResponse(response => response.url().endsWith(`/agents/${metaIds.juno}`)
    && response.request().method() === 'PUT')
  await questionTarget.selectOption(metaIds.room)
  assert((await targetResponse).ok(), 'question target mutation must succeed')
  assert(agents[0].questionChannelId === metaIds.room, 'question target uses the canonical role writer')
  assert(await section.getByRole('link', { name: 'Open question channel' }).getAttribute('href')
    === `/channels/${metaIds.room}`, 'question target opens the canonical channel')
  await h.shot('email-channel', 'draft-support-question-target', { scrollTo: section })
  const on_requestResponse = page.waitForResponse(response => response.url().endsWith(`/agents/${metaIds.juno}`)
    && response.request().method() === 'PUT')
  await supportMode.selectOption('on_request')
  assert((await on_requestResponse).ok(), 'role mutation must succeed')
  assert(agents[0].questionChannelId === metaIds.room, 'changing to On request preserves the configured target')
  const draftResponse = page.waitForResponse(response => response.url().endsWith(`/agents/${metaIds.juno}`)
    && response.request().method() === 'PUT')
  await supportMode.selectOption('draft')
  assert((await draftResponse).ok(), 'role mutation must succeed')
  assert(agents[0].questionChannelId === metaIds.room, 'returning to Draft preserves the configured target')

  const other = { agentId: metaIds.mira, name: 'Helper', visibility: 'team', mode: 'on_request', authorized: true }
  agents = [{ ...candidates[0], mode: 'auto', authorized: false }, other]
  const before = writes.length
  await h.reload()
  await supportMode.waitFor()
  assert(await supportMode.inputValue() === 'draft', 'legacy automatic email role is not presented as Draft')
  same(await values(supportMode), ['on_request', 'draft'], 'legacy email role restored the Auto option')
  assert(writes.length === before && agents.find((agent) => agent.agentId === metaIds.juno).mode === 'auto',
    'reading the legacy role silently saved a new configuration')
  await section.getByText('Prepares replies to new messages. Review each email and press Send yourself.').waitFor()
  await h.shot('email-policy', 'legacy-draft', { scrollTo: section })
  await section.getByRole('button', { name: 'Turn back on', exact: true }).click()
  await section.getByRole('button', { name: 'Turn back on', exact: true }).waitFor({ state: 'detached' })
  same(writes.at(-1), { agentId: metaIds.juno, mode: 'draft', provider: 'email' }, 'reauthorization posted legacy Auto')
  same(agents.find((agent) => agent.agentId === metaIds.mira), other, 'reauthorizing one agent amended another')
  await supportMode.selectOption('on_request')
  await section.locator(`li[data-agent-id="${metaIds.juno}"]`)
    .getByText('Reads and drafts when asked. Review the email and press Send yourself.').waitFor()
  same(writes.at(-1), { agentId: metaIds.juno, mode: 'on_request', provider: 'email' }, 'On request did not save')
  await h.shot('email-policy', 'on-request', { scrollTo: section })

  // The same existing control keeps automatic choices for non-email providers.
  for (provider of ['facebook', 'sms']) {
    agents = [{ ...candidates[0], mode: 'draft', authorized: true }]
    await h.reload()
    await supportMode.waitFor()
    same(await values(supportMode), ['on_request', 'draft', 'auto'], `${provider} lost automatic mode`)
    await supportMode.selectOption('auto')
    await section.getByText("Answers new messages on its own.").waitFor()
    same(writes.at(-1), { agentId: metaIds.juno, mode: 'auto', provider }, `${provider} Auto was rewritten`)
    await h.shot('agent-policy', `${provider}-automatic`, { scrollTo: section })
  }

  provider = 'email'
  const automation = { state: 'on', mode: 'auto', agent: { id: metaIds.juno, name: 'Support' },
    detail: null, activity: null, canResume: true }
  const states = [
    ['on', 'auto', 'Support prepares drafts · a person presses Send'],
    ['on', 'on_request', 'Support drafts when asked · a person presses Send'],
    ['working', 'auto', 'Support is preparing an email draft…'],
    ['paused_by_person', 'auto', 'Drafting paused'],
    ['paused_limit', 'auto', 'Drafting paused'],
    ['paused_authority', 'auto', 'Drafting paused: nobody who manages this account has authorized the agent'],
    ['awaiting_approval', 'auto', 'Support prepared an email for you to review and send'],
  ]
  for (const [state, mode, text] of states) {
    fixture.setConversationAutomation({ ...automation, state, mode, canResume: state !== 'paused_authority' })
    await h.goto(`/comms/conversations/${fixture.ids.conversation}`)
    const line = page.getByTestId('agent-line')
    await line.getByText(text, { exact: true }).waitFor()
    assert(!(await line.innerText()).includes('Auto replies'), 'email status promises automatic sending')
    if (state === 'paused_by_person' || state === 'paused_limit') {
      await line.getByRole('button', { name: 'Resume drafting', exact: true }).waitFor()
    }
    if (state === 'awaiting_approval') await line.getByRole('button', { name: 'Review', exact: true }).waitFor()
    await h.shot('email-policy', `status-${state}-${mode}`)
  }
  fixture.meta.setAutomation(metaIds.dana, 'paused_by_person')
  await h.goto(`/comms/conversations/${metaIds.dana}`)
  await page.getByTestId('agent-line').getByRole('button', { name: 'Resume auto replies', exact: true }).waitFor()

  const folders = createEmailAddressFixtures()
  await context.route('**/api/**', (route, request) => folders.respond(route, request))
  await h.goto(`/admin/email-addresses/mailbox:${folders.ids.mailbox}`)
  const folderHint = page.getByText('Only agents with existing access are available. '
    + 'Sending and approval permissions stay unchanged.', { exact: true })
  await folderHint.waitFor()
  await page.getByLabel('Whole mailbox', { exact: true }).click()
  assert(await page.getByRole('menuitemradio').count() === 2, 'root has exactly No action and the eligible agent')
  assert(await page.getByRole('menuitemradio', { name: 'Same as whole mailbox', exact: true }).count() === 0,
    'whole mailbox cannot inherit')
  await page.getByRole('menuitemradio', { name: 'Support Bot', exact: true }).waitFor()
  await page.getByRole('menuitemradio', { name: 'No action', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await h.shot('email-policy', 'folder-actions', { scrollTo: folderHint })
  same(folders.unhandled, [], 'unexpected folder policy requests')


  const google = createEmailAddressFixtures({ native: true })
  const connection = { id: '77777777-7777-4777-8777-777777777770', provider: 'google', status: 'active',
    externalTenantId: 'personal', externalUserId: 'personal@gmail.example', grantedScopes: [],
    initialSyncCompletedAt: null, lastSuccessfulSyncAt: null, resourceCount: 0, syncedResourceCount: 0,
    createdAt: '2026-10-11T09:00:00.000Z', updatedAt: '2026-10-11T09:00:00.000Z' }
  const oldNote = 'Handle my routine email yourself.'
  const retained = { id: '99999999-9999-4999-8999-999999999991', agentId: google.ids.agentA,
    agentName: 'Support Bot', connectionId: connection.id, accountEmail: connection.externalUserId,
    mode: 'judged', boundary: oldNote, decidedCount: 0, askedCount: 0, expiresAt: null,
    createdAt: connection.createdAt }
  let calendar = { id: 'calendar.write', label: 'Manage calendar events', explains: 'Manage calendar events.',
    risk: 'send', granted: true, declined: false, blocked: false }
  const grantWrites = []
  let retainedGrants = [retained]
  await context.route('**/api/**', (route, request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/gmail/send-grants')) {
      if (request.method() !== 'GET') grantWrites.push(request.postData())
      return json(route, { grants: retainedGrants })
    }
    if (path === '/api/comms/connections') return json(route, { connections: [connection] })
    if (path === `/api/comms/connections/${connection.id}`) {
      return json(route, { ...connection, capabilities: [calendar], resources: [], recentSyncJobs: [] })
    }
    return google.respond(route, request)
  })
  await h.goto(`/settings/accounts/comms:${connection.id}`)
  const calendarSection = page.getByRole('heading', { name: 'Calendar assistance', exact: true })
    .locator('xpath=ancestor::section[1]')
  await calendarSection.getByText('These permissions apply to calendar actions when you ask, '
    + 'never to schedules or automations. These calendar permissions do not authorize sending email.', { exact: true }).waitFor()
  const note = calendarSection.getByRole('textbox', { name: 'What you are happy for your assistant to decide' })
  await note.waitFor()
  assert(await note.inputValue() === oldNote, 'saved calendar note was rewritten')
  assert(await calendarSection.getByRole('button', { name: 'Edit', exact: true }).count() === 0, 'the note is edited in place')
  await h.shot('email-policy', 'calendar-retained', { scrollTo: calendarSection })
  // Visiting the note and leaving it unchanged saves (and re-grants) nothing.
  await note.focus()
  await note.blur()
  assert(grantWrites.length === 0, 'an unchanged calendar note re-granted')
  const newNote = 'Handle routine updates only. Ask before anything with guests.'
  await note.fill(newNote)
  await note.blur()
  for (let attempt = 0; attempt < 100 && grantWrites.length === 0; attempt += 1) await page.waitForTimeout(50)
  const written = JSON.parse(grantWrites[0] ?? '{}')
  assert(written.boundary === newNote && written.duration === '30d' && written.mode === 'judged',
    'a changed calendar note did not re-grant for 30 days on blur')
  await h.shot('email-policy', 'calendar-note-saved', { scrollTo: calendarSection })
  // That was the one deliberate change; nothing below may write.
  grantWrites.length = 0
  await calendarSection.getByRole('button', { name: 'Let an agent handle calendar actions…', exact: true }).click()
  const grantForm = page.getByTestId('add-send-authorization-form')
  await grantForm.getByRole('button', { name: 'Scheduling only', exact: true }).click()
  assert(await grantForm.getByRole('textbox').inputValue() === 'Create or update calendar events and meeting links '
    + 'when I ask. Ask me before inviting guests.', 'new calendar note promises unreviewed email sending')
  await h.shot('email-policy', 'calendar-new-note', { scrollTo: grantForm })
  await grantForm.getByRole('button', { name: 'Cancel', exact: true }).click()
  calendar = { ...calendar, blocked: true }
  await h.reload()
  await page.getByRole('heading', { name: 'Permissions', exact: true }).waitFor()
  await calendarSection.getByRole('button', { name: 'Revoke', exact: true }).waitFor()
  await note.waitFor()
  assert(await calendarSection.getByTestId('add-send-authorization').count() === 0,
    'blocked calendar writes still offer new standing permissions')
  await h.shot('email-policy', 'calendar-blocked')
  calendar = { ...calendar, blocked: false, granted: false }
  await h.reload()
  await page.getByRole('heading', { name: 'Permissions', exact: true }).waitFor()
  await calendarSection.getByRole('button', { name: 'Revoke', exact: true }).waitFor()
  assert(await calendarSection.getByTestId('add-send-authorization').count() === 0,
    'ungranted calendar writes still offer new standing permissions')
  calendar = { ...calendar, granted: true }
  connection.status = 'disconnected'
  await h.reload()
  await calendarSection.getByRole('button', { name: 'Revoke', exact: true }).waitFor()
  assert(await calendarSection.getByTestId('add-send-authorization').count() === 0,
    'inactive accounts still offer new standing permissions')
  retainedGrants = []
  await h.reload()
  await page.getByRole('heading', { name: 'Permissions', exact: true }).waitFor()
  assert(await calendarSection.count() === 0, 'an unavailable calendar shows an empty permission section')
  same(grantWrites, [], 'reading or cancelling calendar permission controls silently saved grants')
  assert(retained.boundary === oldNote, 'legacy standing note was silently amended')
  same(google.unhandled, [], 'unexpected Google policy requests')
  await page.goto(`${adminUrl}/e2e/finance-cards/index.html?scenario=clients-question`)
  const card = page.getByTestId('customer-question')
  await card.getByRole('heading', { name: 'Answer for a customer' }).waitFor()
  await card.getByText('book-customer@example.test', { exact: true }).waitFor()
  assert(await card.getByRole('textbox').count() === 1, 'the colleague gets exactly one answer field')
  await card.getByRole('button', { name: 'Share answer', exact: true }).click()
  assert(await page.evaluate(() => window.__financePosts.length) === 0, 'empty answers must not be shared')
  await card.getByLabel('Answer to share with this customer').fill('Jo, jeden podepsaný výtisk máme, np 🙂')
  await h.shot('customer-question', 'ready-to-share', { scrollTo: card })
  await card.getByRole('button', { name: 'Share answer', exact: true }).click()
  await card.getByText('Answer shared; the customer’s agent is resuming.', { exact: true }).waitFor()
  const submitted = await page.evaluate(() => window.__financePosts[0].body)
  assert(submitted.actionKey === 'share_answer' && submitted.values.answer === 'Jo, jeden podepsaný výtisk máme, np 🙂',
    'only the exact intentional answer reaches the card response contract')
  assert(!await card.getByText('Sent to the customer.', { exact: true }).count(), 'sharing cannot claim SMTP delivery')
  await h.shot('customer-question', 'answer-shared', { scrollTo: card })
}


await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  for (const [viewport, width, height] of [['desktop', 1280, 800], ['phone', 390, 844]]) {
    const h = await createHarness(browser, { viewport, width, height, shots })
    try {
      await checkPolicy(h); await h.close()
    const localized = await createHarness(browser, { viewport, width, height, shots, locale: 'cs' })
    await localized.goto('/e2e/finance-cards/index.html?scenario=clients-question')
    const localizedCard = localized.page.getByTestId('customer-question')
    await localizedCard.getByRole('heading', { name: 'Odpověď pro zákazníka' }).waitFor()
    await localizedCard.getByLabel('Odpověď ke sdílení s tímto zákazníkem').fill('Jo, jeden podepsaný výtisk máme, np 🙂')
    await localized.shot('customer-question', 'ready-to-share', { scrollTo: localizedCard })
    await localizedCard.getByRole('button', { name: 'Sdílet odpověď', exact: true }).click()
    await localizedCard.getByText('Odpověď byla sdílena; zákazníkův agent pokračuje.', { exact: true }).waitFor()
    await localized.shot('customer-question', 'answer-shared', { scrollTo: localizedCard })
    await localized.close()
    }
    catch (error) {
      await h.page.screenshot({ path: join(shots, `${viewport}-email-policy-failed.png`), fullPage: true })
      process.stderr.write(`${h.page.url()}\n${h.errors.join('\n')}\n`
        + `${(await h.page.locator('body').innerText()).slice(0, 4000)}\n`)
      throw error
    }
    process.stdout.write(`${viewport} email policy and non-email mode preservation passed\n`)
  }
} finally { await browser.close(); await admin.stop() }
