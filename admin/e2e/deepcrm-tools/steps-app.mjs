import assert from 'node:assert/strict'

import { drive, openScenario, shoot, writes } from './helpers.mjs'

/**
 * Cases 43 and 44: `/admin/apps/deep-crm` in each of the team's five DeepCRM
 * states for an owner or admin and a member, Refresh and Sync as me pressed
 * with their in-flight, refused and repaired lines, the Agents tab's Choose
 * tools; and the route to the same team connection from Customer records.
 */

const AGENT = '70000000-0000-4000-8000-000000000020'
const PA = '70000000-0000-4000-8000-000000000022'

/** The hero's DeepCRM line, as the one control block renders it. */
const controls = (page) => page.getByTestId('deep-crm-team-controls')

const openApp = async (browser, viewport, state, viewer, tab = 'about') => {
  const opened = await openScenario(browser, viewport, `scenario=app&state=${state}&viewer=${viewer}&tab=${tab}`)
  // The readiness response and the directory that supplies the team name arrive independently.
  if (['ready', 'not_selected', 'not_synced'].includes(state)) {
    await controls(opened.page).filter({ hasText: 'Sales' }).waitFor()
  } else await controls(opened.page).waitFor()
  assert.equal(await controls(opened.page).getAttribute('data-state'), state.replace(/_(config|down)$/u, ''))
  return opened
}

const buttons = (page) => controls(page).getByTestId('deep-crm-team-control')

/** On a phone the hero is one column and its button is full width under the line. */
const assertFullWidthButton = async (page, viewport) => {
  if (viewport.width !== 390 || await buttons(page).count() === 0) return
  const [line, button] = await Promise.all([
    controls(page).locator('p').first().boundingBox(),
    buttons(page).first().boundingBox(),
  ])
  assert.ok(Math.abs(button.width - line.width) <= 2, `the button spans the line (${button.width} vs ${line.width})`)
  assert.ok(button.y > line.y, 'the button sits under the line')
}

/**
 * About: DeepCRM's own groups in its order with their counts, read from the
 * tool-groups route; nothing to list until the team's tools have been read.
 * The team's managed instance is not anybody's account, so About counts none.
 */
const assertAbout = async (page, state) => {
  const about = page.getByTestId('app-capabilities')
  await about.waitFor()
  if (state === 'not_selected' || state === 'not_synced') {
    await about.getByText('DeepCRM\'s tools appear here once it is linked to this team and its tools have been read.',
      { exact: true }).waitFor()
    return
  }
  const groups = about.locator('[data-deep-crm-group]')
  await groups.first().waitFor()
  assert.deepEqual(await groups.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-deep-crm-group'))),
    ['schema', 'records', 'links', 'lists-views', 'activity', 'search-quality', 'compliance', 'io'])
  assert.match(await groups.first().innerText(), /Schema\s+18 tools · 16 need a grant/u)
  assert.equal(await page.getByText('Accounts', { exact: true }).count(), 0, 'no account is counted')
}

const EXPECTED = {
  ready: {
    owner: { buttons: ['Refresh tools'], line: /^On for Sales 75 tools in 8 groups · synced .+$/u,
      link: ['Choose which tools each agent holds', '/admin/apps/deep-crm?tab=agents'] },
    member: { buttons: [], line: /^On for Sales 75 tools in 8 groups · synced .+$/u, link: null },
  },
  not_selected: {
    owner: { buttons: [], line: new RegExp('^DeepCRM could not be linked to this team\\. '
      + 'DeepCRM connects automatically through Sales’s UnlikeOtherAI identity\\.$', 'u'),
      link: ['Try linking again', '/comms/customers'] },
    member: { buttons: [], line: new RegExp('^DeepCRM could not be linked to this team\\. '
      + 'DeepCRM connects automatically through Sales’s UnlikeOtherAI identity\\.$', 'u'), link: null,
      note: 'Ask a team owner or admin to check the connection.' },
  },
  not_synced: {
    owner: { buttons: ['Sync as me'], line: /^DeepCRM is Sales's CRM, but its tools have not been read yet\.$/u,
      link: null, note: 'The list will be kept up to date as you.' },
  },
  needs_reauthorization: {
    owner: { buttons: ['Sync as me'], line: /^Needs attention\. The list has not been refreshed since .+: the sign-in it was kept up to date with no longer works\. Agents keep the tools they have\.$/u,
      link: null, note: 'The list will be kept up to date as you.' },
  },
  unavailable_config: {
    owner: {
      buttons: [], link: null,
      line: new RegExp('^Not set up on this Nessie\\. DeepCRM needs an app key and UnlikeOtherAI sign-in on the server\\.$', 'u'),
    },
  },
  unavailable_down: {
    owner: { buttons: ['Refresh tools'], line: /^DeepCRM could not be reached\. The last try was .+\. Agents keep the tools they have\.$/u,
      link: null },
  },
}

/** 43: the hero in each state, for whoever can repair it and whoever cannot. */
export const appStates = async (browser, viewport) => {
  for (const [state, viewers] of Object.entries(EXPECTED)) {
    for (const [viewer, expected] of Object.entries(viewers)) {
      const { close, page } = await openApp(browser, viewport, state, viewer)
      const label = `app ${state} for ${viewer}`
      assert.match(await controls(page).locator('p').first().innerText(), expected.line, `${label}: the line`)
      assert.deepEqual(await buttons(page).allInnerTexts(), expected.buttons, `${label}: what may be pressed`)
      const link = controls(page).getByTestId('deep-crm-team-link')
      if (expected.link) {
        assert.equal(await link.innerText(), expected.link[0], `${label}: the way forward`)
        assert.equal(await link.getAttribute('href'), expected.link[1])
      } else {
        assert.equal(await link.count(), 0, `${label}: no link`)
      }
      if (expected.note) await controls(page).getByText(expected.note, { exact: true }).waitFor()
      // There is no switch here: the team's CRM choice is the only one.
      assert.equal(await controls(page).getByRole('switch').count(), 0, `${label}: no toggle`)
      assert.equal(await page.getByTestId('app-detail-cta').count(), 0, `${label}: no Connect`)
      await assertFullWidthButton(page, viewport)
      await assertAbout(page, state)
      await shoot(page, `app-${state.replaceAll('_', '-')}-${viewer}`, viewport)
      await close(label)
    }
  }
}

/** 43: Refresh in flight, then refused; Sync as me in flight, then the fresh line. */
export const appRefreshAndSync = async (browser, viewport) => {
  {
    const { close, page } = await openApp(browser, viewport, 'ready', 'owner')
    await buttons(page).first().click()
    const pressed = buttons(page).first()
    await page.waitForFunction(() => window.__deepCrmTools?.syncPending === true)
    assert.equal(await pressed.innerText(), 'Reading DeepCRM\'s tools…')
    assert.equal(await pressed.isDisabled(), true, 'one read at a time')
    assert.deepEqual((await writes(page)).at(-1), {
      body: { adoptIdentity: false }, method: 'POST', path: '/api/v1/integrations/products/deep-crm/sync',
    }, 'Refresh keeps the sync identity')
    await shoot(page, 'app-refresh-in-flight', viewport)
    await drive(page, 'releaseSync', 'unreachable')
    await controls(page).getByText('DeepCRM could not be reached. Agents keep the tools they have; try again later.',
      { exact: true }).waitFor()
    assert.equal(await buttons(page).first().innerText(), 'Refresh tools')
    await shoot(page, 'app-refresh-error', viewport)
    // Refresh signs as the presser: a session without a UOA sign-in for the team is told so.
    await buttons(page).first().click()
    await page.waitForFunction(() => window.__deepCrmTools?.syncPending === true)
    await drive(page, 'releaseSync', 'sign-in')
    await controls(page).getByText('Sign in with UnlikeOtherAI in this team, then try again.', { exact: true })
      .waitFor()
    await shoot(page, 'app-refresh-sign-in', viewport)
    await close('app refresh')
  }
  {
    const { close, page } = await openApp(browser, viewport, 'not_synced', 'owner')
    await buttons(page).first().click()
    await page.waitForFunction(() => window.__deepCrmTools?.syncPending === true)
    assert.deepEqual((await writes(page)).at(-1).body, { adoptIdentity: true }, 'Sync as me adopts the presser')
    await shoot(page, 'app-sync-in-flight', viewport)
    await drive(page, 'releaseSync', 'ok')
    await page.locator('[data-testid="deep-crm-team-controls"][data-state="ready"]').waitFor()
    await controls(page).getByText('On for Sales', { exact: true }).waitFor()
    await shoot(page, 'app-sync-done', viewport)
    await close('app sync as me')
  }
}

/** 43: the Agents tab — one row per agent with Choose tools, which opens that agent's DeepCRM section. */
export const appAgentsTab = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=app&state=ready&viewer=owner&tab=agents')
  await controls(page).waitFor()
  const choose = page.getByTestId('app-agent-choose-tools')
  await choose.first().waitFor()
  assert.deepEqual(await choose.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href'))), [
    `/admin/agents/${AGENT}?tab=access#agent-tool-deep-crm`,
    `/admin/agents/${PA}?tab=access#agent-tool-deep-crm`,
  ])
  assert.deepEqual(await choose.allInnerTexts(), ['Choose tools', 'Choose tools'])
  await shoot(page, 'app-agents-tab', viewport)
  // Choose tools pushes the agent's Access tab at its DeepCRM anchor (which
  // opens the section on arrival: `accessArrival`).
  await choose.first().click()
  await page.waitForFunction((agent) => {
    const location = window.__deepCrmRouter?.state.location
    return location?.pathname === `/admin/agents/${agent}` && location.search === '?tab=access'
      && location.hash === '#agent-tool-deep-crm'
  }, AGENT)
  await page.locator('[id^="agent-tool-deep-crm-"]').first().waitFor()
  await shoot(page, 'app-agents-choose-tools-landed', viewport, { fullPage: false })
  await close('app agents tab')
}

/** 44: Customer records links to the team's one DeepCRM status and repair surface. */
export const crmSettings = async (browser, viewport) => {
  for (const state of ['ready', 'not_synced']) {
    const { close, page } = await openScenario(browser, viewport, 'scenario=crm-settings&state=' + state + '&viewer=owner')
    const lifecycle = page.getByRole('link', { name: 'Sales lifecycle', exact: true })
    assert.equal(await lifecycle.getAttribute('href'), '/comms/sales-lifecycle')
    const connection = page.getByRole('link', { name: 'DeepCRM connection', exact: true })
    assert.equal(await connection.getAttribute('href'), '/admin/apps/deep-crm')
    assert.equal(await page.getByRole('button', { exact: true, name: 'Save' }).count(), 0)
    assert.equal(await page.getByRole('textbox', { name: 'Phone attribute (optional)' }).count(), 0)
    if (state === 'ready') await shoot(page, 'crm-settings', viewport)
    await connection.click()
    await controls(page).filter({ hasText: 'Sales' }).waitFor()
    assert.equal(await controls(page).getAttribute('data-state'), state)
    assert.match(await controls(page).locator('p').first().innerText(), EXPECTED[state].owner.line)
    assert.deepEqual(await buttons(page).allInnerTexts(), EXPECTED[state].owner.buttons)
    assert.deepEqual(await writes(page), [], 'checking the connection makes no changes')
    await shoot(page, 'crm-settings-' + state.replaceAll('_', '-'), viewport)
    if (state === 'ready') {
      const agents = controls(page).getByRole('link', { name: 'Choose which tools each agent holds' })
      await agents.click()
      await page.getByTestId('app-agent-choose-tools').first().waitFor()
    } else {
      await controls(page).getByText('The list will be kept up to date as you.', { exact: true }).waitFor()
      await buttons(page).click()
      await page.waitForFunction(() => window.__deepCrmTools?.syncPending === true)
      assert.deepEqual(await writes(page), [{
        method: 'POST', path: '/api/v1/integrations/products/deep-crm/sync', body: { adoptIdentity: true },
      }])
      await drive(page, 'releaseSync', 'ok')
      await controls(page).getByText('On for Sales', { exact: true }).waitFor()
      await shoot(page, 'crm-settings-synced', viewport)
    }
    await close('crm settings ' + state)
  }
}
