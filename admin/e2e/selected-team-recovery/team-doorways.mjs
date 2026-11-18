import assert from 'node:assert/strict'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { ids } from '../read-cache/menu-fixture.mjs'
import { externalA, externalOrg } from './fixtures.mjs'

/** Existing creator/member doorways; no new screen or direct switch call. */
export const verifyTeamDoorways = async ({ page, fixture, name, shot }) => {
  await page.goto(`${ADMIN_URL}/admin/teams`, { waitUntil: 'domcontentloaded' })
  const teams = page.getByRole('table').filter({ visible: true })
  await teams.getByText('Flagged bound B', { exact: true }).waitFor()
  assert.equal(await teams.getByTestId('organization-wide-marker').count(), 0)
  await shot('bound-team-no-auto-membership-marker')
  await teams.getByRole('button', { name: 'Open: Flagged bound B', exact: true }).click()
  await page.waitForURL((url) => url.pathname === `/admin/teams/${ids.team}`)
  const people = page.getByRole('link', { name: 'Manage people', exact: true }).filter({ visible: true })
  await people.waitFor()
  assert((await people.getAttribute('href')).includes('/admin/people'))
  assert(!(await page.locator('body').innerText()).includes('Everyone in the organisation is in this team'))
  await people.scrollIntoViewIfNeeded()
  await shot('bound-team-membership-doorway')

  await page.goto(`${ADMIN_URL}/channels`, { waitUntil: 'domcontentloaded' })
  if (name === 'desktop') await page.waitForURL((url) => /^\/channels\/[^/]+$/u.test(url.pathname))
  const open = () => page.getByRole('button', { name: 'Switch team', exact: true }).filter({ visible: true }).click()
  await open()
  const menu = page.getByRole('menu', { name: 'Teams', exact: true })
  await menu.getByRole('button', { name: 'Selected B, Fixture organisation', exact: true }).waitFor()
  assert.equal(await menu.getByText('Local-only ghost', { exact: true }).count(), 0)
  assert.equal(await menu.getByTestId('organization-wide-marker').count(), 0)
  await shot('actual-UOA-team-directory')
  await menu.getByRole('button', { name: 'Add team', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Create a team', exact: true })
  await dialog.waitFor()
  assert.equal(await dialog.getByRole('switch', { name: 'Just make it org-wide', exact: true }).count(), 0)
  assert.equal(await dialog.getByText('Just make it org-wide', { exact: true }).count(), 0)
  await shot('UOA-create-without-local-auto-membership')
  await dialog.locator('.create-channel-header button').click()
  await dialog.waitFor({ state: 'detached' })
  await open()
  const switched = page.waitForResponse((response) => response.url().endsWith('/api/auth/uoa/team') && response.status() === 200)
  await menu.getByRole('button', { name: 'Source A, Fixture organisation', exact: true }).click()
  await switched
  const call = fixture.calls.find((entry) => entry.path === '/api/auth/uoa/team')
  assert.deepEqual(call.body, { organizationId: externalOrg, teamId: externalA })
  assert.equal(fixture.calls.filter((entry) => entry.path === '/api/auth/switch-context').length, 0)
  await page.getByRole('button', { name: 'Switch team', exact: true }).filter({ visible: true }).waitFor()
  await page.getByRole('button', { name: 'Switch team', exact: true }).filter({ visible: true })
    .and(page.getByTitle('Team: Source A', { exact: true })).waitFor()
  await shot('actual-external-UOA-switch')
}
