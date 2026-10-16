import assert from 'node:assert/strict'
import { clickTab } from '../../../navigation/lib/page.mjs'
import { channels } from './shell-fixture.mjs'
import { builtIn, assistant, fullConfiguration, operationalFields, configurationFields,
  installSystemAgentFixture } from './system-agent-fixture.mjs'

const go = (page, baseURL, path) => page.goto(`${baseURL}${path}`, { waitUntil: 'domcontentloaded' })
const noOperationalPresentation = async (page) => {
  assert.equal(await page.getByText('Private operational canary', { exact: true }).count(), 0)
  assert.equal(await page.getByText(/^Last activ(?:e|ity)/).count(), 0)
  assert.equal(await page.getByRole('heading', { name: 'Recent activity', exact: true }).count(), 0)
  assert.equal(await page.getByRole('tab', { name: 'Activity', exact: true }).count(), 0)
  assert.equal(await page.getByTestId('agent-row-state').count(), 0)
}

const checkSettings = async (page, agent) => {
  await page.getByTestId('agent-tab-settings').waitFor()
  await page.locator('#agent-name').waitFor()
  assert.equal(await page.locator('#agent-name').inputValue(), agent.name)
  assert.equal(await page.locator('#agent-role').inputValue(), agent.role)
  assert.ok(await page.locator('#agent-name').isDisabled(), 'built-in identity remains read-only')
  const voice = page.getByTestId('agent-voice').locator('select')
  assert.equal(await voice.inputValue(), fullConfiguration(agent).voiceName)
  assert.ok(await voice.isDisabled(), 'stored built-in voice remains readable without a generic edit grant')
  await noOperationalPresentation(page)
}

const checkInstructions = async (page, agent) => {
  await page.getByTestId('agent-tab-instructions').waitFor()
  const instructions = page.locator('#agent-system-prompt')
  await instructions.waitFor()
  assert.equal(await instructions.inputValue(), fullConfiguration(agent).systemPrompt)
  assert.ok(await instructions.isDisabled(), 'configuration read does not widen mutation authority')
  await noOperationalPresentation(page)
}

const finalize = ({ fixture, result }) => {
  const operational = fixture.reads.filter(({ path }) => /\/(status|activity|children)$/.test(path))
  assert.deepEqual(operational, [], 'configuration must not request closed global operational reads')
  const detail = fixture.reads.filter(({ path }) => [builtIn.id, assistant.id]
    .some((id) => path === `/api/agents/${id}`))
  assert.ok(detail.length >= 2, 'owning intent and reload both read actual full configuration')
  for (const row of detail) {
    assert.ok(configurationFields.every((field) => row.keys.includes(field)))
    assert.ok(operationalFields.every((field) => !row.keys.includes(field)))
  }
  result.systemConfigurationProof = { reads: fixture.reads,
    operationalReads: operational.length, fullConfigurationReads: detail.length,
    fullVoiceOwner: 'Separate real-PG PA state/broker-input control; no live voice-provider call here.' }
}

export const scenarios = ['member', 'admin'].flatMap((role) => [
  { id: `perf-02-built-in-config-${role}`, ticket: 'PERF-02', fixtureMode: 'mock-http',
    description: 'Built-in table, actual channel drawer, configuration tabs and reload preserve truthful absence',
    prepare: ({ context }) => installSystemAgentFixture(context, role), finalize,
    run: async ({ page, baseURL, fixture }) => {
      await go(page, baseURL, `/channels/${channels[0].id}`)
      await page.getByText('Designer public conversation answer', { exact: true }).waitFor()
      await page.locator('[data-message-id]').getByRole('button', { name: builtIn.name, exact: true }).click()
      const drawer = page.getByRole('dialog', { name: `${builtIn.name} info`, exact: true })
      await drawer.waitFor()
      await drawer.getByText(fullConfiguration(builtIn).systemPrompt, { exact: true }).waitFor()
      fixture.publishStatus()
      await noOperationalPresentation(page)
      await drawer.getByRole('button', { name: 'Open activity', exact: true }).click()
      await page.getByTestId('agent-tab-about').waitFor()
      await noOperationalPresentation(page)
      await go(page, baseURL, '/admin/agents?scope=built-in')
      const row = page.getByRole('button', { name: `Open ${builtIn.name}`, exact: true })
      await row.waitFor()
      await noOperationalPresentation(page)
      await row.click()
      await checkSettings(page, builtIn)
      await clickTab(page, 'Agent sections', 'Instructions')
      await checkInstructions(page, builtIn)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await checkInstructions(page, builtIn)
    } },
  { id: `perf-02-pa-config-${role}`, ticket: 'PERF-02', fixtureMode: 'mock-http',
    description: 'Cold compact PA shell and full owning instructions/manner/voice configuration remain distinct',
    prepare: ({ context }) => installSystemAgentFixture(context, role), finalize,
    run: async ({ page, baseURL, fixture }) => {
      await go(page, baseURL, '/admin/agents?scope=built-in')
      await page.getByRole('button', { name: `Open ${assistant.name}`, exact: true }).click()
      await checkSettings(page, assistant)
      await clickTab(page, 'Agent sections', 'Instructions')
      await checkInstructions(page, assistant)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await checkInstructions(page, assistant)
      await clickTab(page, 'Agent sections', 'Settings')
      await checkSettings(page, assistant)
      assert.ok(!('configSummary' in fixture.paState))
      assert.ok([...configurationFields, ...operationalFields].every((field) => !(field in fixture.paState.agent)))
      assert.ok(fixture.reads.some(({ path }) => path === '/api/personal-assistant'), 'actual cold shell PA read')
    } },
])
