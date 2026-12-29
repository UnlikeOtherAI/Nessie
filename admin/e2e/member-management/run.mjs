import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chooseInviteByEmail } from './invite-by-email.mjs'
import { checkGuestRecovery } from './guest-recovery.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { checkFixtureStorage, markFixtureStorage } from '../support/fixture-storage.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/member-management')
// The fixture's teams: the working team a team roster shows by default, and
// one the viewer reads without working in it (`?otherTeam`).
const DESIGN_ID = '10000000-0000-4000-8000-000000000017'
const SALES_ID = '10000000-0000-4000-8000-000000000019'
const browser = await launchBrowser()
await mkdir(output, { recursive: true })
const calls = (page) => page.evaluate(() => window.memberManagementCalls)
// The roster's strip never collapses into a menu, so its choices are always tabs.
const tab = (page, label) => page.getByRole('tab', { name: label, exact: true }).click()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { width, height: 844 }, hasTouch: width === 390 })
    // All viewers live in the fixture. Never use the host application's sign-in.
    await context.route('**/api/auth/me', (route) => route.fulfill({ status: 401 }))
    await context.route('**/api/auth/refresh', (route) => route.fulfill({ status: 401 }))
    const page = await context.newPage()
    await markFixtureStorage(page)
    // The dev server compiles on demand; a cold page on a busy machine outlasts the default.
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const open = async (params = '') => {
      await page.goto(`${ADMIN_URL}/e2e/member-management/index.html${params}`)
      await page.getByRole('heading', { name: 'Members', exact: true }).waitFor()
      await checkFixtureStorage(page)
    }
    const member = () => page.getByRole('button', { name: 'Open Jakub Rafaj', exact: true })
    for (const [fail, message] of [
      ['organization-read', 'We couldn’t load your organisation access. Try again in a moment.'],
      ['teams-read', 'Teams could not be loaded.'],
    ]) {
      await page.goto(`${ADMIN_URL}/e2e/member-management/index.html?signedIn&scope=team&fail=${fail}`)
      const notice = page.getByRole('alert').filter({ hasText: message })
      await notice.waitFor()
      const reads = () => page.evaluate(() => {
        const paths = window.memberManagementCalls.filter(call => call.method === 'GET').map(call => call.path)
        return [
          paths.filter(path => path === '/api/v1/identity/organizations/current').length,
          paths.filter(path => path === '/api/v1/identity/teams').length,
          paths.filter(path => path.startsWith('/api/v1/identity/people?')).length,
        ]
      })
      assert.deepEqual(await reads(), [1, 1, 0])
      await notice.getByRole('button', { name: 'Retry' }).click()
      await member().waitFor()
      assert.deepEqual(await reads(), fail === 'organization-read' ? [2, 1, 1] : [1, 2, 1])
      assert.equal(await notice.count(), 0)
    }
    await checkGuestRecovery(page, open)
    const dialogClosed = () => page.getByRole('dialog').waitFor({ state: 'hidden' })
    // Member details save as they change; the dialog only closes.
    const close = async () => {
      await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click()
      await dialogClosed()
    }
    // The role write the dialog made by itself, once it has been sent.
    const roleSent = (path, role, team) => page.waitForFunction(([wanted, value, named]) =>
      window.memberManagementCalls.some((call) => call.path.endsWith(wanted) && call.body?.role === value
        && (named === null || call.team === named)), [path, role, team])
    // Screenshots wait for the finite motions in flight (a dialog opening, a
    // toast arriving) so they show the settled screen rather than a fade.
    const settled = () => page.evaluate(() => Promise.all(document.getAnimations()
      .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
      .map((animation) => animation.finished.catch(() => undefined))))
    // A confirmation is a toast in the shell's one polite live region: the
    // dialog that made the change has closed, so the toast is the only word.
    const confirmation = async (title, body) => {
      const card = page.locator('.card-viewport [role="status"]')
        .filter({ hasText: title }).filter({ hasText: body }).first()
      await card.waitFor()
      assert.equal(await page.locator('.card-viewport').getAttribute('aria-live'), 'polite')
      await settled()
      return card
    }
    // Returning to the opening role is a real change. Refuse it once after
    // accepting Admin, then retry without closing the editor.
    for (const scope of ['team', 'organization']) {
      await open(`?scope=${scope}&fail=second-role`)
      await member().click()
      const detail = page.getByRole('dialog')
      const field = detail.getByLabel(scope === 'team' ? 'Role' : 'Organisation role', { exact: true })
      const saved = detail.getByRole('status').filter({ hasText: 'Saved' })
      await field.selectOption('admin')
      await saved.waitFor()
      await field.selectOption('member')
      const retry = detail.getByRole('button', { name: 'Retry', exact: true })
      await retry.waitFor()
      assert.equal(await field.inputValue(), 'admin', 'restore the latest accepted role')
      await retry.click()
      await saved.waitFor()
      assert.equal(await field.inputValue(), 'member')
      assert.deepEqual((await calls(page)).filter((call) => call.path.endsWith('/subject-jakub/role'))
        .map((call) => call.body.role), ['admin', 'member', 'member'])
      await close()
      await member().click()
      assert.equal(await field.inputValue(), 'member')
    }

    // An agent can open the same empty form, never submit it.
    await page.goto(`${ADMIN_URL}/e2e/member-management/index.html?invite=1`)
    await page.getByLabel('Search your organisation', { exact: true }).waitFor()
    await settled()
    await page.screenshot({ path: resolve(output, `${width}-invite-from-chat.png`) })
    await page.keyboard.press('Escape')
    await dialogClosed()
    await page.waitForURL((url) => !url.searchParams.has('invite'))
    assert.equal((await calls(page)).some((call) => call.method === 'POST'), false)
    // A pasted protected URL loads the member's session and the production route gate.
    const deniedUrl = `${ADMIN_URL}/finance/live/payroll?signedIn=1&memberView=1`
    await page.route(deniedUrl, async route => {
      const entry = await page.request.get(`${ADMIN_URL}/e2e/member-management/index.html`)
      await route.fulfill({ contentType: 'text/html', body: (await entry.text())
        .replace('<head>', '<head><base href="/e2e/member-management/">') })
    })
    await page.goto(deniedUrl)
    await page.getByText('You do not have access to this section in this team. Ask a team administrator.').waitFor()
    assert.equal(await page.getByRole('link', { name: 'Finance', exact: true }).count(), 0)
    assert.equal(await page.getByLabel('Opened section').count(), 0)
    await page.getByRole('button', { name: 'Channels', exact: true }).click()
    await page.getByLabel('Opened section').getByText('/channels', { exact: true }).waitFor()
    await page.getByRole('link', { name: 'Docs', exact: true }).click()
    await page.getByLabel('Opened section').getByText('/knowledge-base', { exact: true }).waitFor()
    await page.getByRole('link', { name: 'Dev', exact: true }).click()
    await page.getByLabel('Opened section').getByText('/dev', { exact: true }).waitFor()
    await open('?signedIn=1')
    await page.getByText('Team section defaults', { exact: true }).first().click()
    await page.getByRole('combobox', { name: 'Finance', exact: true }).selectOption('false')
    await member().click()
    const finance = page.getByRole('dialog').getByRole('combobox', { name: 'Finance', exact: true })
    await finance.getByRole('option', { name: 'Team default (deny)' }).waitFor({ state: 'attached' })
    await finance.selectOption('true')
    await page.waitForFunction(() => window.memberManagementCalls.some(call =>
      call.method === 'PATCH' && call.body?.section === 'finance' && call.body.allowed === true))
    await settled()
    await page.screenshot({ path: resolve(output, `${width}-member-section-access.png`) })
    await close()
    await member().click()
    assert.equal(await finance.inputValue(), 'true')
    await finance.selectOption('inherit')
    await close()
    await open()
    await page.locator('button[title="Alerts"]').click()
    await page.getByText('Automatic access to Design needs reauthorization', { exact: true }).click()
    await page.waitForFunction(() => (
      window.location.pathname === '/admin/people'
      && new URLSearchParams(window.location.search).get('tab') === 'automatic'
    ))
    const repair = page.getByRole('button', { name: 'Re-authorize Design', exact: true })
    await repair.waitFor()
    assert.equal(await page.locator('[data-alert-target="true"]').count(), 1)
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-alert-target')), 'true')
    await page.screenshot({ path: resolve(output, `${width}-automatic-membership-alert-repair.png`) })
    await repair.click()
    // A team's repair names the team on screen, the working team here.
    assert.ok((await calls(page)).some((call) => call.path.endsWith('/rules/10000000-0000-4000-8000-000000000015/reauthorize')
      && call.team === DESIGN_ID))
    // The repair stays on its owning Automatic access tab; resume the
    // pre-existing roster assertions from their Active users home.
    await open()
    await member().click()
    assert.equal(await page.getByRole('button', { name: 'Save changes', exact: true }).count(), 0)
    await page.getByLabel('Role', { exact: true }).selectOption('admin')
    // A team roster's write names its team, so it reaches the team on screen.
    await roleSent('/subject-jakub/role', 'admin', DESIGN_ID)
    await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    await settled()
    await page.screenshot({ path: resolve(output, `${width}-role-change.png`) })
    await close()
    await member().click()
    assert.equal(await page.getByLabel('Role', { exact: true }).inputValue(), 'admin')
    await page.getByRole('button', { name: 'Deactivate in organisation', exact: true }).click()
    await page.getByText('They won’t be able to use any team in your organisation until you reactivate them.').waitFor()
    await page.getByTestId('confirm-dialog-confirm').click()
    await dialogClosed()
    // Inactive people are the same list behind the "Show inactive" switch.
    const showInactive = page.getByRole('switch', { name: 'Show inactive', exact: true })
    await showInactive.click()
    await page.getByRole('heading', { name: 'Deactivated members', exact: true }).waitFor()
    await member().click()
    await page.getByRole('button', { name: 'Reactivate in organisation', exact: true }).click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await dialogClosed()
    await showInactive.click()
    await page.getByRole('heading', { name: 'Active members', exact: true }).waitFor()
    await member().click()
    await page.getByRole('button', { name: 'Remove from team', exact: true }).click()
    await page.getByTestId('confirm-dialog-cancel').click()
    assert.equal((await calls(page)).some((call) => call.method === 'DELETE'), false)
    await page.getByRole('button', { name: 'Remove from team', exact: true }).click()
    await page.getByTestId('confirm-dialog-confirm').click()
    await dialogClosed()
    await page.getByText('No active members', { exact: true }).waitFor()
    // Adding someone already in the organisation closes the dialog and says so.
    await page.getByRole('button', { name: 'Invite people', exact: true }).click()
    await page.getByLabel('Search your organisation', { exact: true }).fill('Ondřej')
    await page.getByRole('button', { name: /Ondřej Novák/ }).waitFor()
    await settled()
    await page.screenshot({ path: resolve(output, `${width}-add-existing-member.png`) })
    await page.getByRole('button', { name: /Ondřej Novák/ }).click()
    await dialogClosed()
    assert.ok((await calls(page)).some((call) => call.method === 'POST'
      && call.path === '/api/v1/identity/team/members' && call.body?.uoaSub === 'subject-ondrej' && call.team === DESIGN_ID))
    await confirmation('Member added', 'Ondřej Novák is now in Design.')
    await page.screenshot({ path: resolve(output, `${width}-member-added-confirmation.png`) })

    for (const scope of ['team', 'organization']) {
      await open(`?scope=${scope}`)
      await page.getByRole('button', { name: 'Invite people', exact: true }).click()
      assert.equal(await page.getByText('Set up automatic team access', { exact: true }).count(), 0)
      if (scope === 'team') await chooseInviteByEmail(page)
      else {
        await page.getByText('Invite someone to Design by email.', { exact: true }).waitFor()
        assert.equal(await page.getByRole('checkbox').count(), 0)
        assert.equal(await page.getByText('Items per page', { exact: true }).count(), 0)
      }
      assert.equal(await page.getByLabel('Name (optional)', { exact: true }).getAttribute('maxlength'), '120')
      await page.locator('#invite-email').fill('new@example.test')
      await settled()
      await page.screenshot({ path: resolve(output, `${width}-${scope}-invitation-name-limit.png`) })
      await page.getByRole('button', { name: 'Send invitation', exact: true }).last().click()
      await dialogClosed()
      const sent = (await calls(page)).find((call) => call.method === 'POST' && call.body?.email === 'new@example.test')
      assert.ok(sent)
      await confirmation('Invitation sent', 'new@example.test is invited to Design.')
      await page.screenshot({ path: resolve(output, `${width}-${scope}-invitation-sent.png`) })
      if (scope === 'organization') assert.deepEqual(sent.body.teamIds, [DESIGN_ID])
      else assert.equal(sent.body.teamIds, undefined)
      // Submit the same person to the same target again. The admin sends both
      // requests through to UOA, which owns the atomic resend/no-duplicate
      // behaviour; the fixture retains one actionable pending row.
      await page.getByRole('button', { name: 'Invite people', exact: true }).click()
      assert.equal(await page.getByText('Set up automatic team access', { exact: true }).count(), 0)
      if (scope === 'team') await chooseInviteByEmail(page)
      await page.locator('#invite-email').fill('new@example.test')
      await page.getByRole('button', { name: 'Send invitation', exact: true }).last().click()
      await dialogClosed()
      const repeated = (await calls(page)).filter((call) =>
        call.method === 'POST' && call.body?.email === 'new@example.test')
      assert.equal(repeated.length, 2)
      if (scope === 'organization') assert.deepEqual(repeated[1]?.body.teamIds, [DESIGN_ID])
      await tab(page, 'Pending invitations')
      await page.getByRole('button', { name: 'Open invitation for new@example.test' }).first().waitFor()
      // The fixture retains one actionable row for this team after resubmission.
      assert.equal(await page.getByRole('button', { name: 'Open invitation for new@example.test' }).count(),
        1)
      await page.getByRole('button', { name: 'Open invitation for pending@example.test' }).click()
      await page.getByRole('heading', { name: 'Pending invitation', exact: true }).waitFor()
      await settled()
      await page.screenshot({ path: resolve(output, `${width}-${scope}-pending-invitation.png`) })
      await page.getByRole('button', { name: 'Resend', exact: true }).click()
      await dialogClosed()
      const resent = (await calls(page)).find((call) => call.path.endsWith('/invite-existing/resend'))
      assert.ok(resent)
      if (scope === 'organization') assert.equal(resent.body.teamId, 'team-external')
      await confirmation('Invitation sent again', 'We’ve emailed pending@example.test again.')
      await page.getByRole('button', { name: 'Open invitation for pending@example.test' }).click()
      await page.getByRole('button', { name: 'Cancel invitation', exact: true }).click()
      await page.getByRole('heading', { name: 'Cancel invitation?', exact: true }).waitFor()
      await page.getByText('Pending won’t be able to use it to join Design.', { exact: true }).waitFor()
      await page.getByText('You can invite them again later.', { exact: true }).waitFor()
      await settled()
      await page.screenshot({ path: resolve(output, `${width}-${scope}-cancel-invitation.png`) })
      await page.getByRole('button', { name: 'Cancel invitation', exact: true }).click()
      await dialogClosed()
      assert.ok((await calls(page)).some((call) => call.path.endsWith('/invite-existing/revoke')))
      await confirmation('Invitation cancelled', 'You can invite pending@example.test again at any time.')
    }
    await open('?scope=organization')
    await member().click()
    await page.getByLabel('Organisation role', { exact: true }).selectOption('admin')
    await roleSent('/organization/members/subject-jakub/role', 'admin', null)
    await settled()
    await page.screenshot({ path: resolve(output, `${width}-organization-role-change.png`) })
    await close()
    await member().click()
    assert.equal(await page.getByLabel('Organisation role', { exact: true }).inputValue(), 'admin')
    const designTeam = page.getByRole('switch', { name: 'Design', exact: true })
    for (let attempt = 0; attempt < 40 && !(await designTeam.isChecked()); attempt += 1) {
      await page.waitForTimeout(25)
    }
    assert.equal(await designTeam.isChecked(), true)
    // Pressing a team's switch is the change: the member's teams are written at once.
    await designTeam.uncheck()
    await page.waitForFunction((design) => window.memberManagementCalls.some((call) => call.method !== 'GET'
      && new URL(call.path, 'http://localhost').pathname.endsWith('/teams')
      && Array.isArray(call.body?.teamIds) && !call.body.teamIds.includes(design)), DESIGN_ID)
    await page.evaluate(() => window.refetchMemberManagementQueries())
    assert.equal(await designTeam.isChecked(), false)
    await close()
    await member().click()
    assert.equal(await page.getByRole('switch', { name: 'Design', exact: true }).isChecked(), false)

    await open('?readOnly=1&invite=1')
    await member().waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
    await member().click()
    assert.equal(await page.getByLabel('Role', { exact: true }).isDisabled(), true)
    assert.equal(await page.getByRole('dialog').getAttribute('aria-describedby'), null)
    await page.getByText('You don’t have permission to change their role.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Remove from team', exact: true }).count(), 0)
    await close()
    assert.equal(await page.getByRole('button', { name: 'Invite people', exact: true }).count(), 0)
    await showInactive.click()
    await page.getByText('No deactivated members', { exact: true }).waitFor()
    assert.equal(await page.getByText('Members you deactivate show up here.').count(), 0)
    await showInactive.click()
    await member().waitFor()
    await tab(page, 'Pending invitations')
    await page.getByRole('button', { name: 'Open invitation for pending@example.test' }).click()
    assert.equal(await page.getByRole('button', { name: 'Cancel invitation', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Resend', exact: true }).count(), 0)
    assert.equal((await calls(page)).some((call) => call.method !== 'GET'), false)

    await open('?noPermissions=1')
    assert.equal(await page.getByRole('button', { name: 'Invite people', exact: true }).count(), 0)
    await member().click()
    assert.equal(await page.getByLabel('Role', { exact: true }).isDisabled(), true)
    assert.equal(await page.getByRole('button', { name: 'Remove from team', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Deactivate in organisation', exact: true }).count(), 0)
    await close()
    await tab(page, 'Pending invitations')
    await page.getByRole('button', { name: 'Open invitation for pending@example.test' }).click()
    assert.equal(await page.getByRole('button', { name: 'Resend', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Cancel invitation', exact: true }).count(), 0)

    await open('?scope=organization&noPermissions=1')
    await member().click()
    assert.equal(await page.getByLabel('Organisation role', { exact: true }).isDisabled(), true)
    assert.equal(await page.getByLabel('Organisation role', { exact: true }).inputValue(), 'member')
    assert.equal(await page.getByRole('dialog').getAttribute('aria-describedby'), null)
    assert.equal(await page.getByRole('button', { name: 'Save changes', exact: true }).count(), 0)

    await open('?pendingApproval=1')
    await tab(page, 'Pending invitations')
    await page.getByRole('button', { name: 'Open invitation for pending@example.test' }).click()
    await page.getByText('Waiting for an organisation admin to approve it.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Resend', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Cancel invitation', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Approve', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Deny', exact: true }).count(), 0)
    assert.equal((await calls(page)).some((call) => call.method !== 'GET'), false)

    await open('?fail=role')
    await member().click()
    const roleBefore = await page.getByLabel('Role', { exact: true }).inputValue()
    await page.getByLabel('Role', { exact: true }).selectOption('admin')
    // The refusal is said on the dialog's status line, in the shared words for a 403.
    await page.getByRole('dialog').getByRole('alert').filter({ hasText: 'You do not have permission to do that.' }).waitFor()
    await page.screenshot({ path: resolve(output, `${width}-role-refused.png`) })
    // Refused, the choice draws back to the role the member has.
    assert.equal(await page.getByLabel('Role', { exact: true }).inputValue(), roleBefore)
    await close()
    await member().click()
    assert.equal(await page.getByRole('dialog').getByRole('button', { name: 'Retry' }).count(), 0)

    await open('?slow=1')
    await member().click()
    await page.getByLabel('Role', { exact: true }).selectOption('admin')
    await page.getByRole('status').filter({ hasText: 'Saving…' }).waitFor()
    assert.equal((await calls(page)).filter((call) => call.path.endsWith('/subject-jakub/role')).length, 1)
    await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    await close()

    await open('?fail=invite')
    await page.getByRole('button', { name: 'Invite people', exact: true }).click()
    await chooseInviteByEmail(page)
    await page.locator('#invite-email').fill('draft@example.test')
    await page.getByRole('button', { name: 'Send invitation', exact: true }).last().click()
    // The refusal is said in the shared words for a 403, as a role refusal is.
    await page.getByRole('dialog').getByText('You do not have permission to do that.', { exact: true }).waitFor()
    assert.equal(await page.locator('#invite-email').inputValue(), 'draft@example.test')
    // A refused send keeps the dialog and its draft, and confirms nothing.
    assert.equal(await page.locator('.card-viewport').count(), 0)

    await open('?scope=organization&fail=access')
    await member().click()
    await page.getByText('Team access could not be loaded.', { exact: false }).waitFor()
    assert.equal(await page.getByText('You don’t manage any teams.', { exact: true }).count(), 0)
    assert.equal(await page.getByRole('checkbox').count(), 0)
    await open('?fail=search')
    await page.getByRole('button', { name: 'Invite people', exact: true }).click()
    await page.getByLabel('Search your organisation').fill('Ondřej')
    await page.getByText('Members could not be searched.', { exact: false }).waitFor()
    assert.equal(await page.getByText('No one to add by that name. Try inviting them by email.', { exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Retry', exact: true }).click()

    // A team the viewer reads without working in it: the roster is that
    // team's, every write names it, and the confirmation names it.
    await open('?otherTeam=1')
    const peopleRead = (await calls(page)).find((call) => call.method === 'GET'
      && new URL(call.path, 'http://localhost').pathname === '/api/v1/identity/people')
    assert.equal(new URL(peopleRead?.path ?? '/', 'http://localhost').searchParams.get('team'), SALES_ID)
    await settled()
    await page.screenshot({ path: resolve(output, `${width}-other-team-roster.png`) })
    await member().click()
    await page.getByLabel('Role', { exact: true }).selectOption('admin')
    await roleSent('/subject-jakub/role', 'admin', SALES_ID)
    await close()
    await page.getByRole('button', { name: 'Invite people', exact: true }).click()
    await chooseInviteByEmail(page)
    await page.locator('#invite-email').fill('sales@example.test')
    await page.getByRole('button', { name: 'Send invitation', exact: true }).last().click()
    await dialogClosed()
    assert.ok((await calls(page)).some((call) => call.method === 'POST'
      && call.path === '/api/v1/identity/team/invitations' && call.team === SALES_ID))
    await confirmation('Invitation sent', 'sales@example.test is invited to Sales.')

    // Its automatic access rules are that team's too. Signed in on an instance
    // with automatic team access, somebody who administers Sales is offered
    // the tab there without working in it; the rules read and the repair both
    // name Sales, and what is on screen is Sales's rule, not the working team's.
    await open('?otherTeam=1&signedIn=1')
    const automaticTab = page.getByRole('tab', { name: 'Automatic team access after sign-in', exact: true })
    await automaticTab.waitFor()
    await tab(page, 'Automatic team access after sign-in')
    const salesRepair = page.getByRole('button', { name: 'Re-authorize Sales', exact: true })
    await salesRepair.waitFor()
    assert.equal(await page.getByRole('button', { name: 'Re-authorize Design', exact: true }).count(), 0)
    const rulesRead = (await calls(page)).find((call) => call.method === 'GET'
      && new URL(call.path, 'http://localhost').pathname === '/api/v1/identity/team/automatic-membership')
    assert.equal(new URL(rulesRead?.path ?? '/', 'http://localhost').searchParams.get('team'), SALES_ID)
    await settled()
    await page.screenshot({ path: resolve(output, `${width}-other-team-automatic-access.png`) })
    await salesRepair.click()
    await page.waitForFunction(() => window.memberManagementCalls.some((call) => call.method === 'POST'
      && call.path.endsWith('/reauthorize')))
    assert.ok((await calls(page)).some((call) => call.method === 'POST'
      && call.path === '/api/v1/identity/team/automatic-membership/rules/10000000-0000-4000-8000-000000000020/reauthorize'
      && call.team === SALES_ID))
    assert.deepEqual(errors, [])
    console.log(`Member management ${width}px: role, activation, removal, invitations, confirmations, team access, permissions and failures passed`)
    await context.close()
  }
} finally {
  await browser.close()
}
