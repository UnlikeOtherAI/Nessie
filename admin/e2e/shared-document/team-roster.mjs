import assert from 'node:assert/strict'
import { GRANTEE, PAGE, PERSON, SHARER } from './fixtures.ts'

/** The owner is on the first page. Only the second page contains a person
 * who can receive a grant. A failed second read must not expose a partial list. */
export async function checkPagedRoster(page, url) {
  const rosterPath = '**/api/v1/identity/team/members*'
  const localPath = '**/api/v1/identity/users'
  const cursor = 'after-owner'
  const pages = []
  let localReads = 0
  let refuse = true
  const local = route => { localReads++; return route.fallback() }
  const roster = route => {
    const params = new URL(route.request().url()).searchParams
    const after = params.get('cursor')
    pages.push({ cursor: after, limit: params.get('limit'), status: params.get('status') })
    if (after && refuse) {
      refuse = false
      return route.fulfill({ status: 503, json: { error: { code: 'FAILED', message: 'Roster unavailable' } } })
    }
    const items = after
      ? [{ uoaSub: 'fixture-recipient', userId: GRANTEE, displayName: 'Sam Patel' }]
      : [{ uoaSub: 'fixture-owner', userId: PERSON, displayName: SHARER },
          { uoaSub: 'fixture-unlinked', displayName: 'Unlinked person' }]
    return route.fulfill({ json: {
      data: { items, permissions: {
        addMember: false, changeMemberRole: false, removeMember: false, viewMemberEmail: false,
      } },
      meta: { total: 3, hasMore: !after, nextCursor: after ? null : cursor },
    } })
  }
  await page.route(rosterPath, roster)
  await page.route(localPath, local)
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180_000 })
    await page.getByRole('button', { name: 'Sharing…', exact: true }).click()
    const modal = page.getByRole('dialog')
    const add = modal.getByRole('button', { name: 'Add a person…', exact: true })
    const retry = modal.getByRole('button', { name: 'Retry access check', exact: true })
    await retry.waitFor()
    assert.equal(await add.isDisabled(), true)
    assert.equal(await modal.getByText(/Only you/).count(), 0)
    await retry.click()
    await add.click()
    const picker = page.getByRole('listbox', { name: 'People to share with' })
    const option = picker.getByRole('button', { name: 'Sam Patel', exact: true })
    await option.waitFor()
    const first = { cursor: null, limit: '100', status: 'ACTIVE' }
    const second = { ...first, cursor }
    assert.deepEqual(pages, [first, second, first, second])
    assert.equal(localReads, 0)
    assert.equal(await picker.getByText('Unlinked person', { exact: true }).count(), 0)
    assert.equal(await picker.getByText(SHARER, { exact: true }).count(), 0)
    const posted = page.waitForRequest(request => request.method() === 'POST'
      && new URL(request.url()).pathname === `/api/v1/knowledge/pages/${PAGE}/shares`)
    await option.click()
    assert.equal((await posted).postDataJSON().granteeUserId, GRANTEE)
    const row = modal.getByTestId('share-row').filter({ hasText: 'Sam Patel' })
    await row.getByRole('button', { name: 'Can view', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Remove', exact: true }).click()
    await row.waitFor({ state: 'detached' })
  } finally {
    await page.unroute(rosterPath, roster)
    await page.unroute(localPath, local)
  }
}
