import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * A control is usable only by somebody the server would let use it, and is
 * shown to somebody who could with more standing — disabled, saying who can.
 *
 * `POST`/`DELETE /api/v1/agents/:agentId/bindings` require organisation OWNER or
 * ADMIN standing, while adding a person is any member of the channel. The old
 * members popup drew the agent Add and Remove for everybody, so an ordinary
 * member had two buttons whose only outcome was 403 `POLICY_DENIED`; it then
 * hid them. Details › Agents shows them disabled with the reason (plan R9).
 *
 * Channel membership is deliberately NOT part of the agent authority. An
 * organisation admin administering a room they never joined keeps the agent
 * controls, because management is not participation and placing an agent must
 * not silently make them a member. The third case below is that person, as the
 * server answers for them: the agent controls live, and adding a person too —
 * `POST /api/v1/messaging/channels/:id/members` is `canModifyChannel`, which admits an
 * organisation admin. What they lack is the composer, which is participation
 * and the visibility-affordances suite's.
 */

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/project-usability/channel-agent-controls')
const memberPath = resolve(screenshots, 'member-sees-agent-controls-disabled.png')
const ownerPath = resolve(screenshots, 'owner-has-agent-controls.png')
const adminNonMemberPath = resolve(screenshots, 'admin-non-member-has-agent-controls.png')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  const context = await browser.newContext({ viewport: { height: 900, width: 760 }, locale: 'en-GB' })
  const page = await context.newPage()
  await page.goto(`${ADMIN_URL}/e2e/channel-agent-controls/index.html`)

  const agentAdd = page.getByTestId('channel-agent-add')
  const agentRemove = page.getByTestId('channel-agent-remove')
  const reason = page.getByText('Only an organisation owner or admin can add or remove agents here.', { exact: true })
  const addPeople = page.getByRole('button', { name: 'Add people', exact: true })

  // A channel member who is not an organisation owner or admin.
  await page.getByText('Sales agent', { exact: true }).waitFor()
  assert.equal(await agentAdd.count(), 1, 'the agent Add is shown to a member')
  assert.equal(await agentAdd.isDisabled(), true, 'but disabled: only an owner or admin may place an agent')
  assert.equal(await agentRemove.isDisabled(), true, 'and so is its Remove')
  await reason.waitFor()
  assert.equal(
    await agentAdd.getAttribute('title'),
    'Only an organisation owner or admin can add or remove agents here.',
    'the disabled control says who can use it',
  )

  // The rows and the wider permissions beside them are untouched: the agents
  // are still listed, copying one is still offered, and adding a PERSON — which
  // really is any member of the channel — still works.
  await page.getByText('Support agent', { exact: true }).waitFor()
  assert.ok(await page.getByTitle('Create a copy you own').count() > 0)
  await page.getByText('Colleague', { exact: true }).waitFor()
  assert.equal(await addPeople.isEnabled(), true, 'a member may add a person')
  await mkdir(screenshots, { recursive: true })
  await page.screenshot({ fullPage: true, path: memberPath })

  // The same sections for an organisation owner.
  await page.evaluate(() => {
    window.__channelAgentControlsFixture.setCanManageAgents(true)
  })
  await page.waitForFunction(() => !document.querySelector('[data-testid="channel-agent-add"]')?.hasAttribute('disabled'))
  assert.equal(await agentAdd.isEnabled(), true)
  assert.equal(await agentRemove.isEnabled(), true)
  assert.equal(await reason.count(), 0, 'nobody is told what they can already do')
  await page.screenshot({ fullPage: true, path: ownerPath })

  // An organisation admin who is NOT in this channel. The agent controls stay,
  // because the binding routes take their standing and not their membership;
  // adding a person here does not.
  await page.evaluate(() => {
    window.__channelAgentControlsFixture.setViewerIsMember(false)
  })
  await page.getByText('Viewer', { exact: true }).waitFor({ state: 'detached' })
  assert.equal(await agentAdd.isEnabled(), true, 'an admin outside the channel keeps agent Add')
  assert.equal(await agentRemove.isEnabled(), true, 'an admin outside the channel keeps agent Remove')
  assert.equal(await addPeople.isEnabled(), true, 'and may add a person, as the member route allows them')
  await page.getByText('Colleague', { exact: true }).waitFor()
  await page.screenshot({ fullPage: true, path: adminNonMemberPath })

  await context.close()
  const catalog = JSON.parse(await readFile(resolve(REPO_ROOT, 'admin/src/i18n/locales/en-GB/channels.json')))
  for (const width of [1280, 390]) {
    const bindingContext = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const bindingPage = await bindingContext.newPage()
    const errors = []
    bindingPage.on('pageerror', (error) => errors.push(String(error)))
    await bindingPage.goto(`${ADMIN_URL}/e2e/channel-agent-controls/index.html`)
    await bindingPage.getByText('Support agent', { exact: true }).waitFor()
    await bindingPage.evaluate(() => window.__channelAgentControlsFixture.setCanManageAgents(true))
    const add = bindingPage.getByRole('button', { name: 'Add Support agent to channel', exact: true })
    for (const [code, key] of Object.entries({
      AGENT_VISIBILITY_PRIVATE: 'agentBindingPrivate',
      AGENT_BINDING_CROSS_TEAM: 'agentBindingDifferentTeam',
      AGENT_BINDING_READ_ONLY_CHANNEL: 'agentBindingReadOnly',
    })) {
      await bindingPage.evaluate((refusal) => window.__channelAgentControlsFixture.setBindingRefusal(refusal), code)
      await add.click()
      await bindingPage.getByRole('alert').getByText(catalog.overhaul[key], { exact: true }).waitFor()
      await bindingPage.screenshot({ fullPage: true, path: resolve(screenshots, `${width}-${code}.png`) })
    }
    await bindingPage.evaluate(() => window.__channelAgentControlsFixture.setBindingRefusal(null))
    await add.click()
    await bindingPage.getByRole('button', { name: 'Remove Support agent from channel', exact: true }).waitFor()
    assert.equal(await bindingPage.getByRole('alert').count(), 0, 'successful retry clears the typed refusal')
    assert.equal(await add.count(), 0)
    assert.deepEqual(errors, [])
    await bindingPage.screenshot({ fullPage: true, path: resolve(screenshots, `${width}-binding-saved.png`) })
    const overflow = await bindingPage.evaluate(() => [...document.querySelectorAll('body *')]
      .filter((element) => element.getBoundingClientRect().right > innerWidth)
      .map((element) => ({ tag: element.tagName, class: element.className,
        right: element.getBoundingClientRect().right })))
    assert.ok(await bindingPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      JSON.stringify(overflow))
    await bindingContext.close()
  }
  console.log(
    `Channel agent control proofs passed: ${memberPath}, ${ownerPath}, ${adminNonMemberPath}`,
  )
} finally {
  await browser.close()
  await stopProcess(admin)
}
