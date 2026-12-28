import assert from 'node:assert/strict'
import { chooseInviteGuest } from './invite-by-email.mjs'

// Run only against the in-memory member-management fixture.
export async function checkGuestRecovery(page, open) {
  const dialog = page.getByRole('dialog')
  const email = dialog.locator('#guest-email')
  const send = dialog.getByRole('button', { name: 'Send invitation', exact: true })
  const retry = page.getByRole('button', { name: 'Retry', exact: true })
  const launch = dialog.getByRole('checkbox', { name: 'Launch', exact: true })
  const proof = dialog.getByRole('checkbox', { name: 'First proof', exact: true })
  const refresh = () => page.evaluate(() => window.refetchMemberManagementQueries())
  const writes = () => page.evaluate(() => window.memberManagementCalls.filter(call => call.method !== 'GET'))
  const invite = async (fail) => {
    await open(`?scope=team&fail=${fail}`)
    await page.getByRole('button', { name: 'Invite people', exact: true }).click()
    await chooseInviteGuest(page)
    await email.fill('guest@example.test')
  }
  await invite('guests')
  await retry.waitFor()
  assert.equal(await send.isDisabled(), true)
  await retry.click()
  await proof.waitFor()
  assert.equal(await email.inputValue(), 'guest@example.test')
  assert.deepEqual(await writes(), [])

  await invite('guest-empty')
  await dialog.getByText('There are no projects you can share.', { exact: false }).waitFor()
  assert.equal(await send.isDisabled(), true)
  await email.press('Enter')
  assert.deepEqual(await writes(), [])

  await invite('guest-refresh')
  await proof.check()
  await refresh()
  await retry.waitFor()
  assert.equal(await send.isDisabled(), true)
  assert.equal(await proof.count(), 0)
  // A keyboard or programmatic form submission must honour the same failed read.
  await email.evaluate(input => input.form.requestSubmit())
  await retry.click()
  await launch.waitFor()
  assert.equal(await proof.count(), 0)
  assert.equal(await launch.isChecked(), false)
  await send.click()
  await dialog.getByText('Choose at least one project.', { exact: true }).waitFor()
  assert.deepEqual(await writes(), [])
  await launch.check()
  await send.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await writes(), [{
    method: 'POST', path: '/api/v1/identity/team/guest-invitations', team: '10000000-0000-4000-8000-000000000017',
    body: { email: 'guest@example.test', projectIds: ['10000000-0000-4000-8000-000000000082'] },
  }])

  // A guest keeps their existing project even when the manager cannot offer it to new guests.
  await open('?scope=team&fail=guest-projects')
  await page.getByRole('tab', { name: 'Guests', exact: true }).click()
  await page.getByRole('button', { name: 'Change projects', exact: true }).click()
  await proof.check()
  await refresh()
  await proof.waitFor({ state: 'hidden' })
  assert.equal(await launch.isChecked(), true)
  await dialog.getByRole('button', { name: 'Save projects', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await writes(), [{
    method: 'PUT', path: '/api/v1/identity/team/guests/10000000-0000-4000-8000-000000000083/projects',
    team: '10000000-0000-4000-8000-000000000017', body: { projectIds: ['10000000-0000-4000-8000-000000000082'] },
  }])

  for (const [label, fail] of [
    ['Change projects', 'guest-refresh'], ['Remove', 'guest-refresh'], ['Remove', 'guest-left'],
  ]) {
    await open(`?scope=team&fail=${fail}`)
    await page.getByRole('tab', { name: 'Guests', exact: true }).click()
    const action = page.getByRole('button', { name: label, exact: true })
    await action.click()
    await dialog.waitFor()
    await refresh()
    await dialog.waitFor({ state: 'hidden' })
    if (fail === 'guest-refresh') {
      await retry.click()
      await action.waitFor()
      assert.equal(await dialog.count(), 0, 'retry does not replay the previous review')
    } else {
      await page.getByText('No guests yet', { exact: true }).waitFor()
    }
    assert.deepEqual(await writes(), [])
  }
}
