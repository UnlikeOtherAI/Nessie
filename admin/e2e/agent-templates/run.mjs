import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { clickTab } from '../navigation/lib/page.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/*
 * The Agent templates screens over the fixture (docs/standards/agent-templates.md):
 * the list, one template with its next step, an upload landing on its own
 * review, a safety check that passes and one that finds something, publishing,
 * an agent's own page, and the reader who is not a platform superuser.
 * Desktop and phone. Screenshots go outside the checkout.
 */

const LIST = '/admin/advanced/agent-templates'
const screenshots = resolve(process.env.NESSIE_AGENT_TEMPLATES_SCREENSHOTS
  ?? resolve(homedir(), '.nessie', 'testing', 'agent-templates'))
const fixture = (at, extra = {}) =>
  `${ADMIN_URL}/e2e/agent-templates/index.html?${new URLSearchParams({ at, ...extra })}`

const reuseExisting = process.env.NESSIE_AGENT_TEMPLATES_REUSE_SERVER === '1'
if (!reuseExisting) await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting })
const browser = await launchBrowser()
const errors = []
let activePage
const open = async (viewport, at, extra) => {
  const page = await browser.newPage({ locale: 'en-GB', viewport })
  activePage = page
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(30_000)
  await page.goto(fixture(at, extra), { timeout: 180_000, waitUntil: 'domcontentloaded' })
  return page
}
const shot = (page, name) => page.screenshot({ path: resolve(screenshots, `${name}.png`) })
const calls = (page) => page.evaluate(() => window.__agentTemplates.calls)
const noSidewaysScroll = async (page, where) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 1, `${where} scrolls sideways by ${overflow}px`)
}
// A strip on a wide screen, a menu on a phone: one helper presses either.
const openTab = (page, name) => clickTab(page, 'Parts of this template', name)
const DESKTOP = { height: 900, width: 1280 }
const PHONE = { height: 844, width: 390 }

const checkListingAndNotes = async (viewport) => {
  const page = await open(viewport, `${LIST}/sales-director?tab=listing`)
  const listing = page.getByTestId('template-listing')
  const summary = listing.getByLabel('What it does, in a sentence or two')
  const research = listing.getByRole('checkbox', { name: 'Allow research', exact: true })
  const saved = listing.getByText('Saved. Teams get it when you publish.', { exact: true })
  const description = 'Checks prospects before the weekly review.'
  const instructions = 'Connect the customer directory.'
  await summary.fill(description)
  await research.uncheck()
  await listing.getByRole('button', { name: 'Save', exact: true }).click()
  await saved.waitFor()
  await research.check()
  assert.equal(await saved.count(), 0, 'an unsaved setup step clears the saved confirmation')
  await research.uncheck()
  await saved.waitFor()
  await summary.fill('')
  assert.equal(await saved.count(), 0, 'an invalid edit is not saved')
  await summary.fill('Do not copy this unsaved summary into the notes update.')
  await research.check()

  await openTab(page, 'After it is added')
  const install = page.getByTestId('template-note-install')
  const after = page.getByTestId('template-note-after-import')
  const saveNotes = page.getByTestId('template-notes-save')
  const notesSaved = page.getByTestId('template-notes').getByRole('status')
  assert.equal(await notesSaved.count(), 0)
  await install.fill(instructions)
  await saveNotes.click()
  await page.locator('[data-testid="template-notes-save"]:disabled').filter({ hasText: /^Save$/u }).waitFor()
  await notesSaved.waitFor()
  assert.equal(await notesSaved.textContent(), 'Saved. Teams get it when you publish.')
  await after.fill('Unsaved first conversation')
  assert.equal(await notesSaved.count(), 0, 'either note can make the working copy dirty')
  await openTab(page, 'How it is offered')
  assert.equal(await summary.inputValue(), description)
  assert.equal(await research.isChecked(), false)
  assert.equal(await saved.count(), 0, 'reopening a tab does not repeat its success message')
  await openTab(page, 'After it is added')
  assert.equal(await install.inputValue(), instructions)
  assert.equal(await after.inputValue(), '')
  assert.ok(await saveNotes.isDisabled())
  assert.equal(await notesSaved.count(), 0, 'returning to the notes does not claim a new save')
  const writes = (await calls(page)).filter(({ method }) => method === 'PUT').map(({ body }) => body)
  assert.deepEqual(writes.map(({ revision }) => revision), [0, 1], 'only explicit saves wrote a revision')
  assert.deepEqual(writes[1].package, { ...writes[0].package, install: instructions })
  await page.close()
}

const checkPendingNotes = async (viewport) => {
  const page = await open(viewport, `${LIST}/sales-director?tab=after`, { save: 'held' })
  const notes = page.getByTestId('template-notes')
  const install = notes.getByTestId('template-note-install')
  const after = notes.getByTestId('template-note-after-import')
  const save = notes.getByTestId('template-notes-save')
  const error = notes.getByTestId('template-problems')
  const saved = notes.getByRole('status')
  await install.fill('Set up the directory.')
  await after.fill('Ask which day to review.')
  await save.click()
  await notes.getByRole('button', { disabled: true }).waitFor()
  assert.ok(await install.isDisabled() && await after.isDisabled())
  assert.equal(await saved.count(), 0)
  await page.getByRole('button', { name: 'Refuse save' }).click()
  await error.waitFor()
  assert.equal(await page.getByText(await error.innerText(), { exact: true }).count(), 1)
  assert.equal(await install.inputValue(), 'Set up the directory.')
  assert.equal(await after.inputValue(), 'Ask which day to review.')
  assert.ok(await install.isEditable() && await after.isEditable())
  await after.fill('Ask which time to review.')
  await save.click()
  await error.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Complete save' }).click()
  await saved.waitFor()
  assert.ok(await save.isDisabled() && await install.isEditable() && await after.isEditable())
  assert.equal(await after.inputValue(), 'Ask which time to review.')
  await install.fill('')
  assert.equal(await saved.count(), 0)
  const writes = (await calls(page)).filter(({ method }) => method === 'PUT')
  assert.deepEqual(writes.map(({ body }) => body.revision), [0, 0])
  assert.equal(writes[1].body.package.afterImport, 'Ask which time to review.')
  await page.close()
}

const checkCategoryEdits = async (viewport) => {
  const page = await open(viewport, `${LIST}/researcher`, { tools: 'apps' })
  const edit = page.getByRole('button', { name: 'Open: Researcher', exact: true })
  const form = page.getByTestId('template-agent-form')
  const category = (name) => form.getByRole('checkbox', { name, exact: true })
  const web = category('Web & research')
  const browserCategory = category('Browser')
  const finish = (name) => form.getByRole('button', { name, exact: true }).click()
  await edit.click()
  assert.ok(await web.isChecked() && await browserCategory.isChecked())
  await form.getByTestId('template-agent-exact-tools').getByText('Tools switched on or off').click()
  await form.getByText('Help desk (1)', { exact: false }).waitFor()
  await form.getByLabel('Job').fill('Checks the sources')
  await finish('Save')
  await edit.click()
  assert.equal(await form.getByLabel('Job').inputValue(), 'Checks the sources')
  assert.ok(await browserCategory.isChecked())
  await browserCategory.uncheck()
  await finish('Cancel')
  await edit.click()
  assert.ok(await browserCategory.isChecked(), 'cancelled changes must not alter the saved selection')
  await browserCategory.uncheck()
  await finish('Save')
  await edit.click()
  assert.ok(await web.isChecked())
  assert.equal(await browserCategory.isChecked(), false)
  const writes = (await calls(page)).filter((call) => call.method === 'PUT')
  assert.deepEqual(writes.map(({ body }) => body.revision), [1, 2])
  assert.deepEqual(writes.map(({ body }) => body.package.agents[0].toolCategories), [['web', 'browser'], ['web']])
  for (const { body } of writes) {
    assert.deepEqual(body.package.agents[0].apps, [
      { catalogueKey: 'helpdesk', name: 'Help desk', toolIds: ['read_ticket'] },
    ])
  }
  await page.close()
}

const checkReadRecovery = async (viewport) => {
  for (const [path, destination] of [
    [LIST, 'agent-templates-page'],
    [`${LIST}/researcher?tab=listing`, 'template-listing'],
    [`${LIST}/researcher/agents/researcher`, 'template-agent-form'],
    [`${LIST}/researcher/add-agent`, 'template-agent-form'],
  ]) {
    const page = await open(viewport, path, { read: 'once' })
    await page.getByText('Agent templates could not be loaded.').waitFor()
    assert.equal(await page.getByTestId('template-missing').count(), 0)
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await retry.click()
    await page.getByTestId(destination).waitFor()
    assert.equal(await retry.count(), 0)
    const location = await page.evaluate(() => window.__agentTemplatesRouter.state.location)
    assert.equal(location.pathname + location.search, path)
    assert.deepEqual(await calls(page), [])
    await page.close()
  }
  const missing = await open(viewport, `${LIST}/missing-template`)
  await missing.getByTestId('template-missing').waitFor()
  assert.equal(await missing.getByRole('button', { name: 'Retry', exact: true }).count(), 0)
  await missing.close()
  for (const path of [`${LIST}/researcher`, `${LIST}/researcher/agents/researcher`]) {
    const gated = await open(viewport, path, { cached: '1', superAdmin: '0' })
    await gated.getByTestId('templates-not-superuser').waitFor()
    assert.equal(await gated.getByRole('heading', { name: 'Researcher', exact: true }).count(), 0)
    assert.equal(await gated.getByRole('button', { name: 'Publish', exact: true }).count(), 0)
    assert.equal(await gated.getByTestId('template-agent-form').count(), 0)
    await gated.close()
  }
}

try {
  await mkdir(screenshots, { recursive: true })
  for (const viewport of [DESKTOP, PHONE]) {
    await checkReadRecovery(viewport)
    await checkCategoryEdits(viewport)
    await checkListingAndNotes(viewport)
    await checkPendingNotes(viewport)
  }

  // The list: built-ins are always there, and only a template with news says so.
  const page = await open(DESKTOP, LIST)
  await page.getByRole('heading', { name: 'Agent templates', exact: true }).waitFor()
  const list = page.getByTestId('agent-templates-page')
  await list.getByText('Sales Director', { exact: true }).waitFor()
  // The state is also written under the name for a phone, hidden here: read what is shown.
  await list.locator(':text-is("Changes not published"):visible').waitFor()
  assert.equal(await list.locator(':text-is("The version that ships with Nessie"):visible').count(), 1,
    'only the unchanged built-in says it is as shipped')
  await shot(page, 'list-1280')

  // One template with changes waiting: the next step is where the person is.
  await page.getByRole('button', { name: 'Open: Researcher' }).click()
  const detail = page.getByTestId('agent-template-page')
  await detail.getByTestId('template-teams-get').getByText('Teams get the version that ships with Nessie.').waitFor()
  await detail.getByTestId('template-next-step').getByText('These changes have not had their safety check.').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Publish', exact: true }).isDisabled(), true,
    'unchecked changes cannot be published')
  await shot(page, 'detail-unchecked-1280')
  await detail.getByTestId('template-run-check').click()
  await detail.getByText('The safety check passed. Publish when you are ready.').waitFor()
  await shot(page, 'detail-ready-1280')

  // What publishing would change, line by line.
  await openTab(page, 'Changes')
  const changes = page.getByTestId('template-changes')
  await changes.getByText('Researcher · Instructions').waitFor()
  await changes.locator('[data-diff="added"]').getByText('Always name the page each fact came from.').waitFor()
  // The strip's highlight slides to the pressed tab: photograph it once it has arrived.
  await page.waitForTimeout(500)
  await shot(page, 'changes-1280')

  // Publishing asks once, then teams get it.
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  const confirm = page.getByRole('dialog')
  await confirm.getByText('Every team is offered this version of Researcher from now on.', { exact: false }).waitFor()
  await confirm.getByRole('button', { name: 'Publish', exact: true }).click()
  await detail.getByTestId('template-teams-get').getByText(/Teams get version 1, published on/u).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Publish', exact: true }).count(), 0,
    'nothing is left to publish')
  assert.ok((await calls(page)).some((call) => call.path.endsWith('/researcher/publish')))
  await shot(page, 'detail-published-1280')

  // Uploading a package: no file is said so, then the upload lands on its own review.
  await page.goto(fixture(LIST), { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Upload package' }).click()
  const upload = page.getByRole('dialog', { name: 'Upload a package' })
  await upload.getByRole('button', { name: 'Upload', exact: true }).click()
  await upload.getByText('Choose a package file.').waitFor()
  await upload.getByTestId('template-upload-file').setInputFiles({
    buffer: Buffer.from('PK fixture'), mimeType: 'application/zip', name: 'sales-team.nessie-agent.zip',
  })
  await shot(page, 'upload-dialog-1280')
  await upload.getByRole('button', { name: 'Upload', exact: true }).click()
  await page.getByTestId('agent-template-page').getByText('Not offered yet', { exact: true }).waitFor()
  await page.getByText('The safety check passed. Publish when you are ready.').waitFor()
  assert.match(page.url(), /index\.html/u)
  // What the upload did besides replacing the working copy is said once, here.
  const report = page.getByTestId('template-import-report')
  await report.getByText('Proposal method', { exact: false }).waitFor()
  await report.getByText('The package\'s pictures were kept for Sales lead.').waitFor()
  await shot(page, 'uploaded-check-1280')

  // The two notes a hire starts from: what to connect, and what the lead goes through first.
  await openTab(page, 'After it is added')
  const notes = page.getByTestId('template-notes')
  assert.match(await notes.getByTestId('template-note-install').inputValue(), /Connect \*\*HubSpot\*\*/u)
  assert.equal(await notes.getByTestId('template-notes-save').isDisabled(), true, 'nothing to save yet')
  await notes.getByTestId('template-note-after-import').fill('Ask which day the weekly review should run.')
  await page.waitForTimeout(500)
  await shot(page, 'after-added-1280')
  await notes.getByTestId('template-notes-save').click()
  await page.getByTestId('template-next-step').getByText('These changes have not had their safety check.').waitFor()
  assert.equal((await calls(page)).filter((call) => call.method === 'PUT').at(-1).body.package.afterImport,
    'Ask which day the weekly review should run.')

  // Its team: the chart and every agent, lead first.
  await openTab(page, 'Team')
  const team = page.getByTestId('template-team')
  await team.locator('.team-diagram-svg svg').waitFor()
  assert.equal(await team.locator('.team-diagram-svg .node').count(), 6)
  await team.getByText('Lead', { exact: true }).waitFor()
  await page.waitForTimeout(600)
  await shot(page, 'team-1280')

  // What an agent comes with beyond what the form edits: read here, changed where it came from.
  await page.getByRole('button', { name: 'Open: Pricing checker' }).click()
  const extras = page.getByTestId('template-agent-extras')
  await extras.getByTestId('template-agent-documents').getByText('Documents (1)').click()
  await extras.getByTestId('template-agent-documents').getByText('Knowledge/Price list.md').waitFor()
  await extras.getByTestId('template-agent-checklists').getByText('Checklists (1)').click()
  await extras.getByTestId('template-agent-checklists').getByText('Price check').waitFor()
  await extras.getByTestId('template-agent-exact-tools').getByText('Tools switched on or off').click()
  await extras.getByText('web_search').waitFor()
  assert.equal(await page.getByTestId('template-agent-tools').count(), 0,
    'tools that came switched one by one are not replaced by categories')
  await extras.scrollIntoViewIfNeeded()
  await shot(page, 'agent-extras-1280')
  await page.getByTestId('template-agent-form').getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByTestId('template-team').locator('.team-diagram-svg svg').waitFor()

  // One agent's own page: change its job, and the template has a change to publish.
  await page.getByRole('button', { name: 'Open: Proposal writer' }).click()
  const form = page.getByTestId('template-agent-form')
  await form.getByLabel('Job').fill('drafts proposals, follow-ups and replies')
  await shot(page, 'agent-1280')
  await form.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByTestId('template-team')
    .getByText('drafts proposals, follow-ups and replies', { exact: true }).waitFor()
  await page.getByTestId('template-next-step').getByText('These changes have not had their safety check.').waitFor()

  // Adding an agent says who hands it work; an unfinished form says what is missing.
  await page.getByTestId('template-add-agent').click()
  const added = page.getByTestId('template-agent-form')
  await added.getByRole('button', { name: 'Add this agent' }).click()
  assert.ok(await added.getByText('Fill this in.').count() >= 3)
  await added.getByLabel('Name').fill('Meeting booker')
  await added.getByLabel('Job').fill('offers times and books the call')
  await added.getByLabel('When to hand it work, and what comes back').fill('Hand it a contact. It returns a booked time.')
  await added.getByLabel('Instructions').fill('You book meetings. Offer three times and confirm the one chosen.')
  await added.getByRole('button', { name: 'Add this agent' }).click()
  await page.getByTestId('template-team').getByText('Meeting booker', { exact: true }).waitFor()
  // The chart redraws with the new agent: wait for the seventh box rather than read mid-draw.
  await page.getByTestId('template-team').locator('.team-diagram-svg .node').nth(6).waitFor()
  assert.equal(await page.getByTestId('template-team').locator('.team-diagram-svg .node').count(), 7)
  const saved = (await calls(page)).filter((call) => call.method === 'PUT').at(-1)
  assert.deepEqual(saved.body.package.team.at(-1),
    { from: 'sales-lead', purpose: 'Hand it a contact. It returns a booked time.', to: 'meeting-booker' })

  // Store text of an agent hired from the store.
  await page.goto(fixture(`${LIST}/sales-director?tab=listing`), { waitUntil: 'domcontentloaded' })
  await page.getByTestId('template-listing').getByLabel('Offered to').waitFor()
  await shot(page, 'listing-1280')

  // A check that finds something: Publish stays shut, and the page says where to look.
  const found = await open(DESKTOP, `${LIST}/researcher`, { check: 'blocked' })
  await found.getByTestId('template-run-check').click()
  await found.getByTestId('template-next-step').getByText('The safety check found a problem.', { exact: false }).waitFor()
  assert.equal(await found.getByRole('button', { name: 'Publish', exact: true }).isDisabled(), true)
  await found.getByRole('button', { name: 'See what it found' }).click()
  const check = found.getByTestId('template-check')
  await check.getByTestId('template-check-found').waitFor({ state: 'attached' })
  await check.getByText('Check details').click()
  // Named as the editor names it, not as a file.
  await check.getByText('Researcher · Instructions').waitFor()
  await found.waitForTimeout(500)
  assert.equal(await found.getByRole('button', { name: 'See what it found' }).count(), 0,
    'the tab it points to is already open')
  await shot(found, 'check-found-1280')
  await found.close()

  // A package that cannot be read says every reason, and nothing is stored.
  const refused = await open(DESKTOP, LIST, { upload: 'invalid' })
  await refused.getByRole('button', { name: 'Upload package' }).click()
  const refusedDialog = refused.getByRole('dialog', { name: 'Upload a package' })
  await refusedDialog.getByTestId('template-upload-file').setInputFiles({
    buffer: Buffer.from('PK fixture'), mimeType: 'application/zip', name: 'broken.zip',
  })
  await refusedDialog.getByRole('button', { name: 'Upload', exact: true }).click()
  const problems = refusedDialog.getByTestId('template-problems')
  await problems.getByText('agents/reviewer/AGENTS.md is missing.').waitFor()
  await problems.getByText('notes.txt does not belong to anything in package.json.').waitFor()
  await problems.getByText('This package cannot be used:').waitFor()
  assert.equal(await refusedDialog.getByRole('button', { name: 'Upload', exact: true }).isDisabled(), true,
    'a refused file is not sent again')
  await shot(refused, 'upload-refused-1280')
  await refused.close()

  // An agent's own page: what a download would hold and what stays behind, then the file.
  const exporting = await open(DESKTOP, '/fixture/agent-package')
  await exporting.getByTestId('agent-package-open').click()
  const packageDialog = exporting.getByTestId('agent-package-dialog')
  await packageDialog.getByTestId('agent-package-agents').getByText('Sales lead', { exact: true }).waitFor()
  await packageDialog.getByText('3 documents · 1 checklist · 2 schedules and triggers · picture').waitFor()
  await packageDialog.getByTestId('agent-package-skills').getByText('Skill files: Sales method').waitFor()
  const leftOut = packageDialog.getByTestId('agent-package-left-out')
  await leftOut.getByText('the document “Customer list” is not included', { exact: false }).waitFor()
  await leftOut.getByText('A sub-agent you cannot open is not included.').waitFor()
  await shot(exporting, 'agent-package-dialog-1280')
  await packageDialog.getByTestId('agent-package-download').click()
  await packageDialog.waitFor({ state: 'detached' })
  assert.ok((await calls(exporting)).some((call) => /^\/api\/v1\/agents\/[^/]+\/package$/u.test(call.path)))
  await exporting.close()

  // Somebody who is not a platform superuser is told so, and nothing is read.
  const stranger = await open(DESKTOP, LIST, { superAdmin: '0' })
  await stranger.getByTestId('templates-not-superuser').waitFor()
  assert.equal(await stranger.getByRole('button', { name: 'Upload package' }).count(), 0)
  await stranger.close()

  // A phone: the list, a template with a team, and an agent's page.
  const phone = await open(PHONE, LIST)
  await phone.getByTestId('agent-templates-page').getByText('Sales Director', { exact: true }).waitFor()
  // A phone shows the name column alone, so what teams get is under each name.
  await phone.getByTestId('agent-templates-page').locator(':text-is("Changes not published"):visible').waitFor()
  await noSidewaysScroll(phone, 'the list')
  await shot(phone, 'list-390')
  await phone.getByRole('button', { name: 'Upload package' }).click()
  const phoneUpload = phone.getByRole('dialog', { name: 'Upload a package' })
  await phoneUpload.getByTestId('template-upload-file').setInputFiles({
    buffer: Buffer.from('PK fixture'), mimeType: 'application/zip', name: 'sales-team.nessie-agent.zip',
  })
  await phoneUpload.getByRole('button', { name: 'Upload', exact: true }).click()
  await phone.getByText('The safety check passed. Publish when you are ready.').waitFor()
  await noSidewaysScroll(phone, 'the uploaded template')
  await shot(phone, 'uploaded-check-390')
  await openTab(phone, 'Team')
  await phone.getByTestId('template-team').locator('.team-diagram-svg svg').waitFor()
  await phone.waitForTimeout(600)
  await noSidewaysScroll(phone, 'the team')
  await shot(phone, 'team-390')
  await phone.getByRole('button', { name: 'Open: Sales lead' }).click()
  await phone.getByTestId('template-agent-form').getByLabel('Instructions').waitFor()
  await noSidewaysScroll(phone, 'an agent')
  await shot(phone, 'agent-390')

  assert.deepEqual(errors, [])
  await writeFile(resolve(screenshots, 'verification.json'), JSON.stringify({
    adminUrl: ADMIN_URL, errors, mode: 'mock-api fixture', passed: true,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(),
    viewports: [DESKTOP, PHONE],
  }, null, 2))
  console.log(`Agent templates browser checks passed; screenshots: ${screenshots}`)
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ fullPage: true, path: resolve(screenshots, 'failure.png') })
    await writeFile(resolve(screenshots, 'failure.json'), JSON.stringify({
      body: await activePage.locator('body').innerText(), errors, failure: String(error), url: activePage.url(),
    }, null, 2))
  }
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
