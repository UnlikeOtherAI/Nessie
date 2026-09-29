#!/usr/bin/env node
// The skills directory in the admin, rendered (docs/standards/skills.md). A
// pure fixture suite over a stubbed ApiClient (`fixture-server.ts`): the real
// Admin › Skills list, New skill, a skill's page and the real Access tab, no
// database.
//
// What it pins:
// - the list's empty state, and the list with a curated and two custom skills
//   on each strip, with how many agents each is on for;
// - New skill: the form, a tool added through the picker, and the one POST
//   the create sends, landing on the new skill's page;
// - Import: the dialog, a folder with a script beside SKILL.md, the result
//   naming the script it left out and the tool it could not name;
// - a custom skill's page for its creator: Edit in place, the PUT it sends,
//   Remove and its confirm, the DELETE, and the list after;
// - a curated skill's page: read-only, Export, no Edit or Remove; and a
//   member reading someone else's custom skill;
// - the Access tab: a team-owned agent's switches pressed on and off with the
//   PUT each sends, the Personal Assistant's for an admin and, disabled with
//   who may, for a member; and a person-owned agent read by someone else.
//
// Every state is shot at 1280 and 390 px under e2e/screenshots/skills/ with
// no sideways scroll.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { currentPath, fixture, openScenario, SHOTS, shoot, VIEWPORTS, waitForWrites } from './helpers.mjs'

const WRITER = '71000000-0000-4000-8000-000000000020'
const PA = '71000000-0000-4000-8000-000000000022'
const RELEASE_NOTES = '71000000-0000-4000-8000-000000000031'
const TRIAGE = '71000000-0000-4000-8000-000000000032'

const listEmpty = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=list&state=empty&viewer=member')
  await page.getByText('No skills yet. Create one, or import a SKILL.md.').waitFor()
  await page.getByRole('button', { name: 'New skill' }).waitFor()
  await shoot(page, 'list-empty', viewport)
  await close('list-empty')
}

const listFull = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=list&viewer=member')
  const rows = page.getByTestId('skill-row')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 3)
  assert.deepEqual(await rows.getByTestId('skill-row-on-for').allInnerTexts(), ['1 agent', '1 agent', '0 agents'])
  await shoot(page, 'list-all', viewport)
  await page.getByRole('tab', { name: 'Provided by Nessie' }).click()
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="skill-row"]').length === 1)
  assert.match(await currentPath(page), /source=curated/)
  await shoot(page, 'list-curated', viewport)
  await page.getByRole('tab', { name: 'Custom' }).click()
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="skill-row"]').length === 2)
  assert.match(await currentPath(page), /source=custom/)
  await shoot(page, 'list-custom', viewport)
  await close('list-full')
}

const newSkill = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=new&viewer=member')
  await page.getByLabel('Name').fill('Weekly summary')
  await page.getByLabel('Description').fill('Summarise a channel’s week for people who were away.')
  await page.getByLabel('Instructions').fill('# Weekly summary\n\nRead the week, then write five lines.')
  const tools = page.getByRole('combobox', { name: 'Tools it wants ready' })
  await tools.click()
  await tools.fill('Message')
  await page.getByRole('option', { name: 'Message history' }).click()
  await page.getByLabel('Rules').fill('Never quote a private conversation.\n\nName the channel first.')
  await shoot(page, 'new-filled', viewport)
  await page.getByRole('button', { name: 'Create skill' }).click()
  const calls = await waitForWrites(page, 1)
  assert.deepEqual(calls[0], {
    body: {
      description: 'Summarise a channel’s week for people who were away.',
      instructions: '# Weekly summary\n\nRead the week, then write five lines.',
      name: 'Weekly summary',
      rules: ['Never quote a private conversation.', 'Name the channel first.'],
      toolIds: ['message_history'],
    },
    method: 'POST',
    path: '/api/skills',
  })
  await page.getByTestId('skill-about').waitFor()
  assert.match(await currentPath(page), /^\/admin\/skills\/71000000-0000-4000-8000-00000000090/)
  await close('new-skill')
}

const importSkill = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=list&viewer=member')
  await page.getByRole('button', { name: 'Import' }).click()
  const dialog = page.getByRole('dialog', { name: 'Import a skill' })
  await dialog.waitFor()
  const skillMd = await fixture(page, 'importSkillMd')
  await dialog.getByTestId('skill-import-input').setInputFiles([
    { buffer: Buffer.from(skillMd), mimeType: 'text/markdown', name: 'SKILL.md' },
    { buffer: Buffer.from('# Checklist\n- Reproduced?'), mimeType: 'text/markdown', name: 'checklist.md' },
    { buffer: Buffer.from('print(1)'), mimeType: 'text/x-python', name: 'run.py' },
  ])
  await dialog.getByText('3 files chosen').waitFor()
  await shoot(page, 'import-chosen', viewport)
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await dialog.getByTestId('skill-import-result').waitFor()
  await dialog.getByText('“Weekly summary” was imported.').waitFor()
  await dialog.getByText('1 tool in the file is not a tool here and was left out:').waitFor()
  assert.deepEqual(await dialog.getByTestId('skill-import-skipped').locator('li').allInnerTexts().then((rows) =>
    rows.map((row) => row.replace(/\s+/g, ' ').trim())),
    ['run.py a script; a skill carries text, never a program'])
  await dialog.getByText('1 reference file imported.').waitFor()
  await shoot(page, 'import-result', viewport)
  const calls = await waitForWrites(page, 1)
  assert.equal(calls[0].path, '/api/skills/import')
  assert.deepEqual(calls[0].body.files.map((file) => file.name), ['SKILL.md', 'checklist.md', 'run.py'])
  await dialog.getByRole('button', { name: 'Open the skill' }).click()
  await page.getByTestId('skill-about').waitFor()
  await close('import')
}

const detailCreator = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=detail&skill=release-notes&viewer=creator')
  await page.getByTestId('skill-about').waitFor()
  await page.getByText('Release notes', { exact: true }).first().waitFor()
  assert.deepEqual(await page.getByTestId('skill-tools').locator('span').allInnerTexts(),
    ['Read document', 'Every Knowledge base tool'])
  await page.getByText('house-style.md').waitFor()
  await page.getByText('Writer', { exact: true }).waitFor()
  await shoot(page, 'detail-custom', viewport)
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByTestId('skill-form').waitFor()
  await page.getByLabel('Name').fill('Release notes, grouped')
  await shoot(page, 'detail-edit', viewport)
  await page.getByRole('button', { name: 'Save' }).click()
  const calls = await waitForWrites(page, 1)
  assert.equal(calls[0].method, 'PUT')
  assert.equal(calls[0].path, `/api/skills/${RELEASE_NOTES}`)
  assert.equal(calls[0].body.name, 'Release notes, grouped')
  assert.deepEqual(calls[0].body.toolIds, ['kb_page_read', 'group:knowledge'])
  await page.getByTestId('skill-about').waitFor()
  // Exact: the reference row's "Remove house-style.md" is a Remove too.
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Remove “Release notes, grouped”?' })
  await confirm.waitFor()
  await shoot(page, 'detail-remove-confirm', viewport)
  await confirm.getByRole('button', { name: 'Remove', exact: true }).click()
  const after = await waitForWrites(page, 2)
  assert.deepEqual([after[1].method, after[1].path], ['DELETE', `/api/skills/${RELEASE_NOTES}`])
  await page.getByTestId('skill-row').first().waitFor()
  assert.equal(await page.getByTestId('skill-row').count(), 2, 'the removed skill left the list')
  await close('detail-creator')
}

const detailCuratedAndReader = async (browser, viewport) => {
  const curated = await openScenario(browser, viewport, 'scenario=detail&skill=curated&viewer=owner')
  await curated.page.getByTestId('skill-about').waitFor()
  await curated.page.getByText('Nothing here can be changed.', { exact: false }).waitFor()
  await curated.page.getByRole('button', { name: 'Export' }).waitFor()
  assert.equal(await curated.page.getByRole('button', { name: 'Edit' }).count(), 0)
  assert.equal(await curated.page.getByRole('button', { name: 'Remove' }).count(), 0)
  assert.equal(await curated.page.getByTestId('skill-rules').locator('li').count(), 2)
  await shoot(curated.page, 'detail-curated', viewport)
  await curated.close('detail-curated')

  const reader = await openScenario(browser, viewport, 'scenario=detail&skill=triage&viewer=member')
  await reader.page.getByTestId('skill-about').waitFor()
  await reader.page.getByTestId('skill-read-only').waitFor()
  assert.equal(await reader.page.getByRole('button', { name: 'Edit' }).count(), 0)
  await shoot(reader.page, 'detail-reader', viewport)
  await reader.close('detail-reader')
}

const accessWriter = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=access&agent=writer&viewer=member')
  const section = page.getByTestId('agent-skills')
  await section.getByTestId('agent-skill-release-notes').waitFor()
  const releaseNotes = section.getByRole('switch', { name: 'Release notes' })
  const triage = section.getByRole('switch', { name: 'Triage bugs' })
  assert.equal(await releaseNotes.getAttribute('aria-checked'), 'true')
  assert.equal(await triage.getAttribute('aria-checked'), 'false')
  assert.equal(await triage.isDisabled(), false, 'a team-owned agent is any member’s to edit')
  await shoot(page, 'access-writer', viewport)
  await triage.click()
  let calls = await waitForWrites(page, 1)
  assert.deepEqual(calls[0], { body: { enabled: true }, method: 'PUT', path: `/api/agents/${WRITER}/skills/${TRIAGE}` })
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="agent-skill-triage-bugs"]')?.getAttribute('data-enabled') === 'true')
  await shoot(page, 'access-writer-on', viewport)
  await releaseNotes.click()
  calls = await waitForWrites(page, 2)
  assert.deepEqual(calls[1], { body: { enabled: false }, method: 'PUT', path: `/api/agents/${WRITER}/skills/${RELEASE_NOTES}` })
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="agent-skill-release-notes"]')?.getAttribute('data-enabled') === 'false')
  await shoot(page, 'access-writer-off', viewport)
  await close('access-writer')
}

const accessAssistant = async (browser, viewport) => {
  const admin = await openScenario(browser, viewport, 'scenario=access&agent=pa&viewer=admin')
  const section = admin.page.getByTestId('agent-skills')
  await section.getByTestId('agent-skill-check-against-the-rules').waitFor()
  const curated = section.getByRole('switch', { name: 'Check against the rules' })
  assert.equal(await curated.getAttribute('aria-checked'), 'true')
  assert.equal(await curated.isDisabled(), false)
  await shoot(admin.page, 'access-pa-admin', viewport)
  await section.getByRole('switch', { name: 'Triage bugs' }).click()
  const calls = await waitForWrites(admin.page, 1)
  assert.deepEqual(calls[0], { body: { enabled: true }, method: 'PUT', path: `/api/agents/${PA}/skills/${TRIAGE}` })
  await admin.close('access-pa-admin')

  const member = await openScenario(browser, viewport, 'scenario=access&agent=pa&viewer=member')
  const memberSection = member.page.getByTestId('agent-skills')
  await memberSection.getByTestId('agent-skill-check-against-the-rules').waitFor()
  await member.page.getByText('Only organisation owners and admins can switch the Personal Assistant’s skills.').waitFor()
  assert.equal(await memberSection.getByRole('switch', { name: 'Triage bugs' }).isDisabled(), true)
  await shoot(member.page, 'access-pa-member', viewport)
  await member.close('access-pa-member')
}

const accessReader = async (browser, viewport) => {
  const { close, page } = await openScenario(browser, viewport, 'scenario=access&agent=outreach&viewer=creator')
  const section = page.getByTestId('agent-skills')
  await section.getByTestId('agent-skill-release-notes').waitFor()
  await page.getByText('Only someone who manages this agent can switch its skills.').waitFor()
  for (const name of ['Check against the rules', 'Release notes', 'Triage bugs']) {
    assert.equal(await section.getByRole('switch', { name }).isDisabled(), true, `${name} is read-only`)
  }
  await shoot(page, 'access-reader', viewport)
  await close('access-reader')
}

const CASES = [
  ['list-empty', listEmpty],
  ['list', listFull],
  ['new', newSkill],
  ['import', importSkill],
  ['detail-creator', detailCreator],
  ['detail-curated and detail-reader', detailCuratedAndReader],
  ['access-writer', accessWriter],
  ['access-pa', accessAssistant],
  ['access-reader', accessReader],
]

// `--case=<prefix>` (repeatable) runs the matching cases only, for a rerun after a fix.
const only = process.argv.slice(2).filter((arg) => arg.startsWith('--case=')).map((arg) => arg.slice('--case='.length))
const selected = only.length === 0 ? CASES : CASES.filter(([name]) => only.some((prefix) => name.startsWith(prefix)))

await mkdir(SHOTS, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const passed = []
try {
  for (const [name, step] of selected) {
    for (const viewport of VIEWPORTS) {
      await step(browser, viewport)
      console.log(`ok  ${name} at ${viewport.width}`)
    }
    passed.push(name)
  }
  console.log(`Skills proofs passed (${passed.length} steps at 1280 and 390); screenshots: ${SHOTS}`)
} catch (error) {
  console.error(`passed before the failure: ${passed.join('; ') || 'none'}`)
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
