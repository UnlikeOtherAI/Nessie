import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/** Members can search across the whole roster. Only a manager gets the
 * placement picker, including a manager who hasn't joined the room. */

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/project-usability/channel-agent-controls')
const memberPath = resolve(screenshots, 'member-roster.png')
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
  const offer = page.getByRole('button', { name: 'Add to this channel', exact: true })
  const addPeople = page.getByRole('button', { name: 'Add people', exact: true })

  // A channel member who is not an organisation owner or admin.
  await page.getByText('Sales agent', { exact: true }).waitFor()
  assert.equal(await agentAdd.count(), 0)
  assert.equal(await agentRemove.count(), 0)
  assert.equal(await offer.count(), 0)
  assert.equal(await page.getByText('Support agent', { exact: true }).count(), 0)
  const filter = page.getByPlaceholder('Search members')
  await filter.fill('researcher')
  await page.getByText('Sales agent', { exact: true }).waitFor()
  assert.equal(await page.getByText('Colleague', { exact: true }).count(), 0)
  assert.equal(await page.getByText('Nobody here matches that search.').count(), 0)
  await filter.fill('nonexistent')
  assert.equal(await page.getByText('Nobody here matches that search.').count(), 1)
  await filter.clear()
  await page.getByText('Colleague', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Remove Colleague from channel' }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByText('Colleague', { exact: true }).waitFor()
  assert.equal(await addPeople.isEnabled(), true, 'a member may add a person')
  await mkdir(screenshots, { recursive: true })
  await page.screenshot({ fullPage: true, path: memberPath })

  // The same sections for an organisation owner.
  await page.evaluate(() => {
    window.__channelAgentControlsFixture.setCanManageAgents(true)
  })
  await offer.waitFor()
  assert.equal(await agentAdd.count(), 0)
  await offer.click()
  await agentAdd.waitFor()
  assert.equal(await agentAdd.isEnabled(), true)
  assert.equal(await agentRemove.isEnabled(), true)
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
    await bindingPage.getByText('Sales agent', { exact: true }).waitFor()
    await bindingPage.evaluate(() => window.__channelAgentControlsFixture.setCanManageAgents(true))
    await bindingPage.getByRole('button', { name: 'Add to this channel' }).click()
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
    const remove = bindingPage.getByRole('button', { name: 'Remove Support agent from channel', exact: true })
    await remove.waitFor()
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
    await remove.click()
    await bindingPage.getByText('Remove Support agent from this channel?').waitFor()
    await bindingPage.getByRole('button', { name: 'Cancel', exact: true }).click()
    await remove.click()
    await bindingPage.getByRole('button', { name: 'Remove from channel', exact: true }).click()
    await remove.waitFor({ state: 'detached' })
    assert.equal(await bindingPage.getByText('Support agent', { exact: true }).count(), 0)
    assert.deepEqual(errors, [])
    await bindingContext.close()
  }
  console.log(
    `Channel agent control proofs passed: ${memberPath}, ${ownerPath}, ${adminNonMemberPath}`,
  )
} finally {
  await browser.close()
  await stopProcess(admin)
}
