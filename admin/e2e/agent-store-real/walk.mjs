import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { call, eventually } from './http.mjs'

export const headerAction = async (page, name) => {
  const button = page.getByRole('button', { exact: true, name }).first()
  if (await button.isVisible().catch(() => false)) return button
  await page.getByRole('button', { name: 'More page actions' }).click()
  return page.getByRole('menuitem', { exact: true, name })
}

export const openPerson = async (browser, token, shots, label, width = 1280) => {
  const context = await browser.newContext({ hasTouch: width === 390, viewport: { height: 844, width } })
  await context.addInitScript((value) => {
    localStorage.setItem('nessie.admin.token', value)
    localStorage.setItem('nessie.admin.language', 'en')
  }, token)
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(180_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  return { context, page, errors, close: async () => {
    assert.deepEqual(errors, [], `${label}: no browser errors`)
    await context.close()
  }, snap: (name) => page.screenshot({ fullPage: true, path: resolve(shots, `${label}-${name}.png`) }) }
}

export const publish = async (person, sourceId, token, audience) => {
  const { page, snap } = person
  await page.goto(`${ADMIN_URL}/admin/agents/${sourceId}/publish`, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('publish-step-choose').waitFor()
  if (audience === 'global') {
    const publicRadio = page.getByTestId('publish-audience').getByRole('radio', { name: /Public/ })
    await page.getByTestId('publish-audience').locator('label').filter({ has: page.getByRole('radio', { name: /Public/ }) }).click()
    assert.equal(await publicRadio.isChecked(), true)
    const changeNote = page.getByLabel('What changed')
    if (await changeNote.count()) await changeNote.fill('The handover method is ready for other organisations.')
  }
  // The listing's own fields, inside the publish step: the agent page behind it has a "Description" field too.
  const choose = page.getByTestId('publish-step-choose').getByTestId('publish-listing-fields')
  await choose.getByLabel('Summary').fill('Helps finish work and prepare a clear handover.')
  await choose.getByLabel('Description').fill('A careful assistant with a repeatable handover procedure.')
  const prepared = page.waitForResponse((response) => response.request().method() === 'POST'
    && response.url().endsWith(`/api/agents/${sourceId}/store/versions`))
  await (await headerAction(page, 'Prepare for publishing')).click()
  const answer = await prepared
  assert.equal(answer.status(), 201, answer.status() === 201 ? undefined : await answer.text())
  const detail = (await answer.json()).data
  await page.getByTestId('publish-step-review').waitFor()
  if (audience === 'global') {
    const checked = await eventually(async () => {
      const version = await call(`/api/agent-store/versions/${detail.versionId}`, { token })
      assert.equal(version.status, 'draft')
      assert.equal(version.gate.unchecked, 0)
      return version
    })
    const decisions = checked.items.flatMap((item) => item.findings
      .filter((finding) => finding.requirement === 'decide').map((finding) => ({ item, finding })))
    assert.equal(decisions.length, 2, 'only the fixture model names need publisher decisions')
    for (const { item, finding } of decisions) {
      assert.equal(item.kind, 'listing')
      assert.equal(finding.detector, 'private.possible')
      await page.getByTestId(`publish-item-${item.id}`).getByTestId('publish-item-select').click()
      const row = page.getByTestId(`publish-finding-${finding.id}`)
      await row.getByTestId('publish-finding-passage-toggle').click()
      assert.match(await row.getByTestId('publish-finding-passage').innerText(), /store-source/)
      const decided = page.waitForResponse((response) => response.request().method() === 'PUT'
        && response.url().endsWith(`/findings/${finding.id}/decision`))
      await row.getByTestId('publish-finding-keep').click()
      assert.equal((await decided).status(), 200)
      await row.getByTestId('publish-finding-kept').waitFor()
    }
  }
  await eventually(async () => {
    const version = await call(`/api/agent-store/versions/${detail.versionId}`, { token })
    assert.equal(version.status, 'draft', JSON.stringify(version).slice(0, 500))
    assert.equal(version.gate.ready, true, JSON.stringify(version.gate))
  })
  await page.waitForFunction(() => document.querySelector('[data-testid="publish-strip"]')
    ?.getAttribute('data-gate-ready') === 'true')
  const fit = await page.getByTestId('publish-items').evaluate((nav) => {
    const panel = document.querySelector('[data-testid="publish-item-panel"]')
    const right = nav.getBoundingClientRect().right
    return {
      columns: innerWidth < 1024 || !panel || right <= panel.getBoundingClientRect().left,
      rows: [...nav.querySelectorAll('[data-testid="publish-item-select"]')]
        .every((row) => row.getBoundingClientRect().right <= right + 1),
    }
  })
  assert.deepEqual(fit, { columns: true, rows: true }, 'long learned titles stay inside the item column')
  await snap(`publish-${audience}-ready`)
  const action = audience === 'global' ? 'Send for review' : 'Publish to your team'
  const sent = page.waitForResponse((response) => response.request().method() === 'POST'
    && response.url().endsWith(`/versions/${detail.versionId}/publish`))
  await (await headerAction(page, action)).click()
  const result = await sent
  assert.equal(result.status(), 200, result.status() === 200 ? undefined : await result.text())
  const published = (await result.json()).data
  await snap(`publish-${audience}-sent`)
  return { ...published, versionId: detail.versionId }
}

/** Hires the listing as `person`, for the whole team (the dialog's default) or just for them. */
export const install = async (person, slug, name, worksFor = 'team') => {
  const { page, snap } = person
  await page.goto(`${ADMIN_URL}/admin/agent-store/${slug}`, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('agent-listing-add').click()
  const form = page.getByTestId('install-listing-form')
  await form.getByLabel('Name').fill(name)
  // The dialog starts on the level the listing was published on; the installer picks it in the real picker.
  const model = form.getByTestId('install-model').getByRole('combobox')
  await model.click()
  await page.getByRole('listbox').getByText('Medium', { exact: true }).click()
  assert.equal(await model.inputValue(), 'Medium')
  const hireFor = form.getByTestId('agent-hire-for')
  if (worksFor === 'me') await hireFor.getByRole('radio', { exact: true, name: 'Just me' }).click()
  assert.equal(await hireFor.getByRole('radio', { exact: true, name: worksFor === 'me' ? 'Just me' : 'The whole team' })
    .getAttribute('aria-checked'), 'true')
  await snap(`install-choices-${worksFor}`)
  const posted = page.waitForResponse((response) => response.request().method() === 'POST'
    && response.url().endsWith(`/listings/${slug}/install`))
  await form.getByTestId('install-submit').click()
  const response = await posted
  assert.equal(response.status(), 201, response.status() === 201 ? undefined : await response.text())
  const result = (await response.json()).data
  await page.waitForURL(`**/admin/agents/${result.agentId}`)
  // The toast says who it now works for: the team by name, or just the person.
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  await page.getByText(new RegExp(worksFor === 'me'
    ? `^${escaped} now works just for you\\.$`
    : `^${escaped} now works for .+\\.$`)).waitFor()
  await page.getByRole('heading', { exact: true, name }).waitFor()
  await page.getByTestId('agent-manager').waitFor()
  await snap(`installed-${worksFor}`)
  return result.agentId
}

export const approve = async (person, versionId, items) => {
  const { page, snap } = person
  await page.goto(`${ADMIN_URL}/admin/advanced/agent-store-review/${versionId}?tab=inside`,
    { waitUntil: 'domcontentloaded' })
  const approveButton = page.getByTestId('review-approve')
  await approveButton.waitFor()
  assert.equal(await approveButton.isDisabled(), true)
  for (const item of items.filter((item) => ['identity', 'working_rules'].includes(item.kind))) {
    await page.getByTestId(`listing-item-${item.id}`).getByTestId('listing-item-toggle').click()
  }
  await eventually(async () => assert.equal(await approveButton.isDisabled(), false))
  await snap('review-read')
  const decided = page.waitForResponse((response) => response.request().method() === 'POST'
    && response.url().endsWith(`/review/${versionId}/decision`))
  await approveButton.click()
  const response = await decided
  assert.equal(response.status(), 204)
  await snap('review-approved')
}
