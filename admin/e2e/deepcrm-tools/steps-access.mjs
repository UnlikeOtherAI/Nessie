import assert from 'node:assert/strict'

import { deepCrmSection, drive, group, openScenario, shoot, toolRow, writes } from './helpers.mjs'

/**
 * Cases 38–42 and 46: an agent's Access tab with DeepCRM in it — the section
 * per team, DeepCRM's own groups and tools, the explicit caption and the
 * stale grant, the mixed group switch, Save's two requests, the member's and
 * reader's and Personal Assistant's views, the doorway when no team has
 * DeepCRM, two teams, and a DeepCRM deploy redrawing the open section live.
 */

const AGENT = '70000000-0000-4000-8000-000000000020'
const SALES = '70000000-0000-4000-8000-000000000002'
const SUPPORT = '70000000-0000-4000-8000-000000000003'

const checkCommunications = async (page, { builtIn = false } = {}) => {
  await page.getByText('Email is not available here yet.', { exact: true }).waitFor()
  assert.equal(await page.getByTestId('agent-email-controls').count(), 0)
  const empty = page.getByTestId('agent-clients-channels-empty')
  if (builtIn) {
    assert.equal(await empty.count(), 0)
    assert.equal(await page.getByTestId('agent-clients-channels').count(), 0)
  } else {
    const channels = empty.getByRole('link', { name: 'Open Channels', exact: true })
    await channels.waitFor()
    assert.equal(await channels.getAttribute('href'), '/comms/accounts')
  }
}

// DeepCRM's eight groups, in DeepCRM's order, with what the Sales Assistant holds at rest.
const GROUPS_AT_REST = [
  ['Schema', '1/18', 'mixed'],
  ['Records', '8/12', 'mixed'],
  ['Links', '0/3', 'false'],
  ['Lists and views', '0/9', 'false'],
  ['Activities, tasks and pipelines', '3/14', 'mixed'],
  ['Search, quality and merge', '0/5', 'false'],
  ['Compliance', '0/6', 'false'],
  ['Files, exports, changes and webhooks', '0/8', 'false'],
]

const sectionHeader = (page, title = 'DeepCRM') =>
  deepCrmSection(page, title).getByRole('button', { name: new RegExp(`^${title}`) }).first()

/** The section's header row: its opener, its count and its switch. */
const sectionRow = (page, title = 'DeepCRM') => sectionHeader(page, title).locator('xpath=..')

/** The registry id a tool row carries (`agent-tool-<id>`). */
const registryId = async (page, name) =>
  (await toolRow(page, name).row.getAttribute('id')).replace(/^agent-tool-/, '')

const openSection = async (page, title = 'DeepCRM') => {
  const header = sectionHeader(page, title)
  await header.waitFor()
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click()
  await page.getByRole('button', { name: /^Schema, / }).first().waitFor()
}

const openGroup = async (page, label) => {
  const { header } = group(page, label)
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click()
  await page.locator(`#${await header.getAttribute('aria-controls')}`).waitFor()
}

const waitForWrites = async (page, count) => {
  await page.waitForFunction((expected) => (window.__deepCrmTools?.calls.length ?? 0) >= expected, count)
  return writes(page)
}

/** 38: the owner — every switch theirs, a group switch moving both classes and saving as it is pressed. */
export const accessOwner = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=access&viewer=owner')
  const header = sectionHeader(page)
  await header.waitFor()
  await checkCommunications(page)
  assert.equal(await header.getAttribute('aria-expanded'), 'false', 'the DeepCRM section is closed at rest')
  assert.match(await sectionRow(page).innerText(), /DeepCRM[\s\S]*12\/75 enabled/,
    'the closed section says what the agent holds')
  assert.equal(await sectionRow(page).getByRole('switch').getAttribute('aria-label'), 'Enable all DeepCRM tools',
    'the closed section carries its own switch')
  assert.equal(await deepCrmSection(page).getAttribute('id'), `agent-tool-deep-crm-${SALES}`)
  const summary = page.getByTestId('agent-access-deep-crm')
  assert.equal((await summary.innerText()).split('\n')[0],
    'DeepCRM for Sales: 12 of 75 tools on. When you ask it, it acts in DeepCRM as you.')
  await shoot(page, 'access-owner-closed', viewport)

  await openSection(page)
  const headers = page.locator(`[id^="deep-crm-${SALES}-"][id$="-header"]:not([id="deep-crm-${SALES}-header"])`)
  assert.deepEqual(await headers.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label'))),
    GROUPS_AT_REST.map(([label, count]) => `${label}, ${count} enabled`), 'DeepCRM’s eight groups, in its order')
  for (const [label, , checked] of GROUPS_AT_REST) {
    assert.equal(await group(page, label).switch.getAttribute('aria-checked'), checked, `${label}'s switch`)
  }
  await shoot(page, 'access-owner-open', viewport)

  // An explicit row says why it is off, and says it to a screen reader first.
  await openGroup(page, 'Records')
  const del = toolRow(page, 'crm_record_delete')
  await del.row.getByText('mcp_crm_record_delete', { exact: true }).waitFor()
  const caption = del.row.getByText('Off until an owner or admin grants it.', { exact: true })
  await caption.waitFor()
  assert.equal(await del.switch.getAttribute('aria-describedby'), await caption.getAttribute('id'))
  assert.equal(await del.switch.isDisabled(), false, 'an owner may grant it')
  assert.equal(await toolRow(page, 'crm_record_get').row.getByText('Off until', { exact: false }).count(), 0,
    'a standard row carries no caption')
  await del.row.scrollIntoViewIfNeeded()
  await shoot(page, 'access-owner-group', viewport, { fullPage: false })

  // A grant DeepCRM's change made stale reads off, says so, and pressing it grants again.
  await openGroup(page, 'Schema')
  const stale = toolRow(page, 'crm_attribute_archive')
  await stale.row.getByText('DeepCRM changed this tool; grant it again.', { exact: true }).waitFor()
  assert.equal(await stale.switch.getAttribute('aria-checked'), 'false')
  assert.equal(await stale.switch.isDisabled(), false)
  await stale.row.scrollIntoViewIfNeeded()
  await shoot(page, 'access-owner-stale', viewport, { fullPage: false })

  // Search narrows the rows, while counts describe the switches' actual scope.
  const search = page.getByRole('searchbox', { name: 'Search tools…' })
  await search.fill('crm_record_delete')
  assert.match(await sectionRow(page).innerText(), /12\/75 enabled/)
  const records = group(page, 'Records').header
  assert.equal(await records.getAttribute('aria-label'), 'Records, 8/12 enabled')
  await records.click()
  assert.equal(await records.getAttribute('aria-expanded'), 'false')
  assert.equal(await del.row.count(), 0)
  await header.click()
  assert.equal(await header.getAttribute('aria-expanded'), 'false')
  await search.fill('crm_schema_get')
  await toolRow(page, 'crm_schema_get').row.waitFor()
  await search.clear()
  await del.row.waitFor()
  await stale.row.waitFor()
  assert.equal((await writes(page)).length, 0, 'opening search results does not change a permission')

  // A mixed switch turns its whole group on, and saves as it is pressed: the
  // explicit row through the registry writer first, then the ordinary policy
  // in the agent PUT. Both classes move for an owner.
  const deleteId = await registryId(page, 'crm_record_delete')
  let before = (await writes(page)).length
  await group(page, 'Records').switch.click()
  assert.equal(await group(page, 'Records').switch.getAttribute('aria-checked'), 'true')
  assert.equal(await group(page, 'Records').header.getAttribute('aria-label'), 'Records, 12/12 enabled')
  let sent = (await waitForWrites(page, before + 2)).slice(before)
  assert.deepEqual(sent.map((call) => `${call.method} ${call.path}`), [
    `PATCH /api/v1/integrations/mcp/tools/${deleteId}/policy-targets/${AGENT}`,
    `PUT /api/v1/agents/${AGENT}`,
  ], 'the grant, then the generic PUT, with no Save to press')
  assert.deepEqual(sent[0].body, { enabled: true })
  for (const name of ['crm_records_bulk_assert', 'crm_record_restore']) {
    assert.equal(sent[1].body.toolPolicy[await registryId(page, name)], undefined, `${name} is on: no key`)
  }
  assert.equal(Object.keys(sent[1].body.toolPolicy).includes(deleteId), false,
    'the PUT never carries an explicit grant')

  // An off group's two explicit rows go in one batch PATCH.
  await openGroup(page, 'Search, quality and merge')
  const mergeIds = [await registryId(page, 'crm_merge_records'), await registryId(page, 'crm_unmerge')]
  before = (await writes(page)).length
  await group(page, 'Search, quality and merge').switch.click()
  assert.equal(await group(page, 'Search, quality and merge').switch.getAttribute('aria-checked'), 'true')
  sent = (await waitForWrites(page, before + 2)).slice(before)
  assert.deepEqual(sent.map((call) => `${call.method} ${call.path}`), [
    `PATCH /api/v1/integrations/mcp/tools/policy-targets/${AGENT}`,
    `PUT /api/v1/agents/${AGENT}`,
  ], 'the batch grant, then the generic PUT')
  assert.deepEqual(sent[0].body, {
    entries: mergeIds.map((id) => ({ enabled: true, toolRegistryEntryId: id })),
  }, 'one batch carries every explicit row the switch moved')
  for (const name of ['crm_search', 'crm_data_quality']) {
    assert.equal(sent[1].body.toolPolicy[await registryId(page, name)], undefined, `${name} is on: no key`)
  }
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="agent-tools-save-status"]')?.textContent === '')
  assert.match(await sectionRow(page).innerText(), /21\/75 enabled/, 'the server’s verdict after the saves')
  assert.equal(await del.row.getByText('Off until', { exact: false }).count(), 0)
  await group(page, 'Records').row.scrollIntoViewIfNeeded()
  await shoot(page, 'access-owner-saved', viewport, { fullPage: false })

  // A refused batch sends nothing after it, names the tools it could not save,
  // and draws its switches back to what the server holds.
  await openGroup(page, 'Compliance')
  await drive(page, 'failNextBatch')
  const failedFrom = (await writes(page)).length
  await group(page, 'Compliance').switch.click()
  const alert = page.getByRole('alert').filter({ hasText: 'Could not save these 3 tools' })
  await alert.waitFor()
  assert.match(await alert.innerText(),
    /crm_suppression_remove, crm_record_erase, crm_write_guard_set\..*Nothing after them was saved/su)
  const afterFailure = (await writes(page)).slice(failedFrom)
  assert.deepEqual(afterFailure.map((call) => call.method), ['PATCH'], 'the PUT is never sent after a failed PATCH')
  assert.equal(await group(page, 'Compliance').switch.getAttribute('aria-checked'), 'false',
    'a refused save draws its switches back')
  await shoot(page, 'access-owner-save-failed', viewport)
  await close('access-owner')
}

/** A stale catalogue must not put a retired grant back into the next save. */
export const accessRetiredGrant = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport,
    'scenario=access&viewer=owner&retired=crm_unmerge')
  await openSection(page)
  const label = 'Search, quality and merge'
  await openGroup(page, label)
  const keep = await registryId(page, 'crm_merge_records')
  const retired = await registryId(page, 'crm_unmerge')
  await group(page, label).switch.click()
  await page.getByTestId('agent-tools-save-status').filter({ hasText: 'DeepCRM removed crm_unmerge' }).waitFor()
  assert.equal(await toolRow(page, 'crm_unmerge').row.count(), 0)
  assert.equal(await group(page, label).header.getAttribute('aria-label'), label + ', 4/4 enabled')
  await toolRow(page, 'crm_search').switch.click()
  await waitForWrites(page, 4)
  await page.waitForFunction(() => document.querySelector('[data-testid="agent-tools-save-status"]')?.textContent === '')
  const calls = await writes(page)
  assert.deepEqual(calls.map(call => call.method), ['PATCH', 'PATCH', 'PUT', 'PUT'])
  assert.deepEqual(calls[0].body.entries.map(entry => entry.toolRegistryEntryId), [keep, retired])
  assert.equal(calls[1].path, `/api/v1/integrations/mcp/tools/${keep}/policy-targets/${AGENT}`)
  assert.equal(calls[3].body.toolPolicy[await registryId(page, 'crm_search')], false)
  assert.equal(await toolRow(page, 'crm_unmerge').row.count(), 0)
  await close('access-retired-grant')
}

/** 39: a member who may edit the agent — standard rows theirs, explicit rows an owner's. */
export const accessMember = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=access&viewer=member')
  await sectionHeader(page).waitFor()
  assert.equal(await page.getByText('Only organisation owners and admins can change cloud-browser and other '
    + 'protected tool grants.', { exact: true }).count(), 1, 'the owner-only note once, above the list')
  await openSection(page)
  await openGroup(page, 'Records')
  const del = toolRow(page, 'crm_record_delete')
  assert.equal(await del.switch.isDisabled(), true, 'an explicit row is not a member’s to switch')
  assert.equal(await del.switch.getAttribute('aria-label'), 'crm_record_delete is off')
  await group(page, 'Records').row
    .getByText('Only an owner or admin switches the tool here that needs an owner’s or admin’s grant.',
      { exact: true })
    .waitFor()
  await shoot(page, 'access-member-group', viewport, { fullPage: false })

  // The group switch moves the standard rows only, and saves them as it is
  // pressed; the explicit one keeps its owner's verdict.
  const before = (await writes(page)).length
  assert.equal(await group(page, 'Records').switch.getAttribute('aria-label'), 'Enable the Records tools you can change')
  await group(page, 'Records').switch.click()
  assert.equal(await group(page, 'Records').switch.getAttribute('aria-checked'), 'mixed')
  assert.equal(await group(page, 'Records').switch.getAttribute('aria-label'), 'Disable the Records tools you can change')
  assert.equal(await group(page, 'Records').header.getAttribute('aria-label'), 'Records, 11/12 enabled')
  const sent = (await waitForWrites(page, before + 1)).slice(before)
  await page.waitForTimeout(300)
  assert.deepEqual((await writes(page)).slice(before).map((call) => call.method), ['PUT'],
    'a member saves through the agent PUT alone')
  assert.equal(sent[0].path, `/api/v1/agents/${AGENT}`)
  await shoot(page, 'access-member-saved', viewport, { fullPage: false })
  await group(page, 'Records').switch.click()
  assert.equal(await group(page, 'Records').header.getAttribute('aria-label'), 'Records, 0/12 enabled')
  assert.equal(await group(page, 'Records').switch.getAttribute('aria-label'), 'Enable the Records tools you can change')
  assert.equal(await del.switch.isDisabled(), true)
  const after = await waitForWrites(page, before + 2)
  assert.deepEqual(after.slice(before).map((call) => call.method), ['PUT', 'PUT'])
  await close('access-member')
}

/** 40: a reader of someone else's agent, and the Personal Assistant. */
export const accessReadOnlyAndAssistant = async (browser, viewport) => {
  {
    const { close, page } = await openScenario(browser, viewport, 'scenario=access&viewer=member&agent=outreach')
    await sectionHeader(page).waitFor()
    await checkCommunications(page)
    await page.getByText('Only someone who manages this agent can change these.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Save changes' }).count(), 0, 'nothing to save')
    await openSection(page)
    await openGroup(page, 'Records')
    const switches = deepCrmSection(page).getByRole('switch')
    assert.equal(await switches.evaluateAll((nodes) => nodes.every((node) => node.disabled)), true,
      'every DeepCRM switch is shown, disabled')
    assert.equal(await group(page, 'Records').switch.getAttribute('aria-label'), '8 of 12 Records tools on')
    await shoot(page, 'access-readonly', viewport)
    await close('access-readonly')
  }
  {
    const { close, page } = await openScenario(browser, viewport, 'scenario=access&viewer=owner&agent=pa')
    await checkCommunications(page, { builtIn: true })
    const tools = page.getByTestId('personal-assistant-tools')
    await tools.getByText('It also holds every DeepCRM tool of each team whose CRM is DeepCRM.', { exact: false })
      .waitFor()
    assert.match(await sectionRow(page).innerText(), /75\/75 enabled/)
    await openSection(page)
    await openGroup(page, 'Compliance')
    const switches = deepCrmSection(page).getByRole('switch')
    assert.equal(await switches.evaluateAll((nodes) => nodes.every((node) => node.disabled
      && node.getAttribute('aria-checked') === 'true')), true, 'every DeepCRM tool on, nothing to switch')
    await shoot(page, 'access-pa', viewport)
    await close('access-pa')
  }
}

/** 41: no team the viewer can see has DeepCRM. Owners can check the connection. */
export const accessNotSetUp = async (browser, viewport) => {
  {
    const { close, page } = await openScenario(browser, viewport,
      'scenario=access&viewer=owner&teams=0&state=not_selected')
    const doorway = page.getByTestId('agent-access-deep-crm-doorway')
    await doorway.filter({ hasText: 'DeepCRM is not on for Sales.' }).waitFor()
    assert.equal(await deepCrmSection(page).count(), 0, 'no DeepCRM section')
    const link = doorway.getByRole('link', { name: 'Check DeepCRM connection', exact: true })
    assert.equal(await link.getAttribute('href'), '/admin/apps/deep-crm')
    assert.match(await doorway.innerText(), /^DeepCRM is not on for Sales\./)
    await doorway.scrollIntoViewIfNeeded()
    await shoot(page, 'access-not-set-up-owner', viewport, { fullPage: false })
    await link.click()
    const team = page.getByTestId('deep-crm-team-controls')
    await team.waitFor()
    assert.equal(await team.getAttribute('data-state'), 'not_selected')
    await team.getByText('DeepCRM could not be linked to this team.', { exact: true }).waitFor()
    await team.getByText('DeepCRM connects automatically through Sales’s UnlikeOtherAI identity.', { exact: false }).waitFor()
    const retry = team.getByRole('link', { name: 'Try linking again', exact: true })
    assert.equal(await retry.getAttribute('href'), '/comms/customers')
    assert.equal(await page.getByRole('radio', { name: /^Nessie records/ }).count(), 0)
    await retry.click()
    await page.getByTestId('left-to').waitFor()
    assert.equal(await page.evaluate(() => window.__deepCrmRouter.state.location.pathname), '/comms/customers')
    assert.deepEqual(await writes(page), [], 'following the doorway does not change agent grants')
    await close('access-not-set-up-owner')
  }
  {
    const { close, page } = await openScenario(browser, viewport,
      'scenario=access&viewer=member&teams=0&state=not_selected')
    const doorway = page.getByTestId('agent-access-deep-crm-doorway')
    await doorway.filter({ hasText: 'DeepCRM is not on for Sales.' }).waitFor()
    assert.equal(await doorway.getByRole('link').count(), 0, 'a member is told who can, not given a link')
    assert.equal(await doorway.innerText(),
      'DeepCRM is not on for Sales. Ask a team owner or admin to check the connection.')
    await doorway.scrollIntoViewIfNeeded()
    await shoot(page, 'access-not-set-up-member', viewport, { fullPage: false })
    await close('access-not-set-up-member')
  }
}

/** 42: two teams with DeepCRM — a section each, titled with the team's name. */
export const accessTwoTeams = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=access&viewer=owner&teams=2')
  await sectionHeader(page, 'DeepCRM · Sales').waitFor()
  const titles = await page.locator('[id^="agent-tool-deep-crm-"]').evaluateAll((nodes) => nodes
    .filter((node) => /^agent-tool-deep-crm-[0-9a-f-]{36}$/.test(node.id))
    .map((node) => node.querySelector('button span span')?.textContent))
  assert.deepEqual(titles, ['DeepCRM · Sales', 'DeepCRM · Support'])
  assert.match(await sectionRow(page, 'DeepCRM · Support').innerText(), /47\/75 enabled/)
  assert.equal(await deepCrmSection(page, 'DeepCRM · Support').getAttribute('id'), `agent-tool-deep-crm-${SUPPORT}`)
  const rows = page.getByTestId('agent-access-deep-crm')
  assert.equal(await rows.count(), 2)
  assert.match(await rows.nth(1).innerText(), /DeepCRM here belongs to Support/)
  await shoot(page, 'access-two-teams', viewport)
  await close('access-two-teams')
}

/** 38's landing: the app page's Choose tools address opens the DeepCRM section on arrival. */
export const accessArrival = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=access&viewer=owner',
    { hash: '#agent-tool-deep-crm' })
  const header = sectionHeader(page)
  await header.waitFor()
  await page.waitForFunction(() => document.querySelector('button[aria-expanded="true"][id^="deep-crm-"]'))
  assert.equal(await header.getAttribute('aria-expanded'), 'true', 'the linked section opens on arrival')
  await shoot(page, 'access-choose-tools-arrival', viewport, { fullPage: false })
  await close('access-arrival')
}

/**
 * 46: DeepCRM ships a build while the Access tab is open. The sweep's
 * projection publishes one content-free `integration.product.updated` on the
 * team's lane; the open section must redraw with the new tool and without the
 * retired one, with no reload and no poll.
 */
export const toolsChangedLive = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=access&viewer=owner')
  await openSection(page)
  await openGroup(page, 'Records')
  await toolRow(page, 'crm_record_at').row.waitFor()
  const revised = toolRow(page, 'crm_record_delete')
  const waitForGrant = async (count) => {
    await revised.switch.click()
    await waitForWrites(page, count)
    await page.waitForFunction(() => document.querySelector('[data-testid="agent-tools-save-status"]')?.textContent === '')
    assert.equal(await revised.switch.getAttribute('aria-checked'), 'true')
  }
  await waitForGrant(1)
  try {
    // Something must be listening: the shell opens the stream only for a subscriber.
    await page.waitForFunction(() => window.__deepCrmTools?.streamOpen === true, undefined, { timeout: 15_000 })
    await drive(page, 'changeTools')
    await toolRow(page, 'crm_record_compare').row.waitFor({ timeout: 10_000 })
  } catch {
    const hooks = await page.evaluate(() => window.__deepCrmRealtimeHooks)
    throw new Error('case 46: the open section did not redraw on integration.product.updated '
      + `(${hooks} realtime handler${hooks === 1 ? '' : 's'} mounted from the integrations facades)`)
  }
  await page.waitForFunction(() => ![...document.querySelectorAll('[id^="agent-tool-"] span')]
    .some((node) => node.textContent === 'crm_record_at'))
  await revised.row.getByText('DeepCRM changed this tool; grant it again.', { exact: true }).waitFor()
  assert.equal(await revised.switch.getAttribute('aria-checked'), 'false')
  assert.equal((await writes(page)).length, 1, 'a live change cannot grant the tool again')
  assert.equal(await group(page, 'Records').header.getAttribute('aria-label'), 'Records, 9/12 enabled')
  await shoot(page, 'tools-changed-live', viewport, { fullPage: false })
  await waitForGrant(2)
  assert.deepEqual((await writes(page)).map(call => [call.method, call.body.enabled]),
    [['PATCH', true], ['PATCH', true]], 'only the two user presses grant access')
  await close('tools-changed-live')
}
