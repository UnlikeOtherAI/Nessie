import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { checkFixtureStorage, markFixtureStorage } from '../support/fixture-storage.mjs'

const designId = '10000000-0000-4000-8000-000000000017'
const salesId = '10000000-0000-4000-8000-000000000019'
const output = resolve(process.env.NESSIE_INVITE_EVIDENCE ?? resolve(REPO_ROOT, 'e2e/screenshots/member-management'))
const expectMissingTeam = process.env.INVITE_EXPECT_MISSING_TEAM === '1'
const browser = await launchBrowser()
await mkdir(output, { recursive: true })
const settled = (page) => page.evaluate(() => Promise.all(document.getAnimations()
  .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
  .map((animation) => animation.finished.catch(() => undefined))))

try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390 })
    await context.route('**/api/auth/me', (route) => route.fulfill({ status: 401 }))
    await context.route('**/api/auth/refresh', (route) => route.fulfill({ status: 401 }))
    const page = await context.newPage()
    await markFixtureStorage(page)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    try {
      for (const [scope, teamId, fileScope] of [
        ['organization&uoaActive=1', 'uoa-design-team', 'organization-uoa'],
        ['organization', designId, 'organization'],
        ['team&otherTeam=1', salesId, 'other-team'],
      ]) {
        await page.goto(`${ADMIN_URL}/e2e/member-management/index.html?scope=${scope}`)
        await page.getByRole('button', { name: 'Invite people', exact: true }).click()
        await checkFixtureStorage(page)
        const dialog = page.getByRole('dialog')
        if (scope.startsWith('organization')) {
          if (expectMissingTeam && fileScope === 'organization-uoa') {
            await dialog.getByText('Invite someone to by email.', { exact: true }).waitFor()
            assert.equal(await dialog.getByRole('button', { name: 'Send invitation' }).isDisabled(), true)
            await settled(page)
            await page.screenshot({ path: resolve(output, `${width}-${fileScope}-invite-before.png`) })
            continue
          }
          await dialog.getByText('Invite someone to Design by email.', { exact: true }).waitFor()
          assert.equal(await dialog.getByRole('checkbox').count(), 0)
          assert.equal(await dialog.getByText('Items per page', { exact: true }).count(), 0)
        } else {
          await dialog.getByRole('tab', { name: 'Invite by email', exact: true }).click()
        }
        await settled(page)
        await page.screenshot({ path: resolve(output, `${width}-${fileScope}-invite-after.png`) })
        if (fileScope === 'organization-uoa') {
          await dialog.getByRole('button', { name: 'Send invitation', exact: true }).click()
          await dialog.getByText('Enter an email address.', { exact: true }).waitFor()
          assert.equal(await page.evaluate(() => window.memberManagementCalls
            .some((call) => call.method === 'POST')), false)
          await settled(page)
          await page.screenshot({ path: resolve(output, `${width}-${fileScope}-empty-after.png`) })
        }
        const email = `${fileScope}-${width}@example.test`
        await dialog.locator('#invite-email').fill(email)
        await dialog.getByRole('button', { name: 'Send invitation', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        const calls = await page.evaluate(() => window.memberManagementCalls)
        const sent = calls.find((call) => call.method === 'POST' && call.body?.email === email)
        assert.ok(sent, `${scope} invitation was sent`)
        if (scope.startsWith('organization')) assert.deepEqual(sent.body.teamIds, [teamId])
        else assert.equal(sent.team, teamId)
        await page.getByRole('tab', { name: 'Pending invitations', exact: true }).click()
        await page.getByRole('button', { name: `Open invitation for ${email}` }).waitFor()
        await settled(page)
        await page.screenshot({ path: resolve(output, `${width}-${fileScope}-sent-after.png`) })
      }
      for (const [reason, manageBilling, otherTeam] of [
        ['seats', true, false], ['seats', false, false], ['payment', true, false], ['payment', false, false],
        ['payment', true, true], ['payment', false, true],
        ['setup', true, false], ['setup', false, false], ['setup', true, true], ['setup', false, true],
      ]) {
        const query = (otherTeam ? 'scope=team&otherTeam=1' : 'scope=organization')
          + '&uoaActive=1&fail=' + reason + (manageBilling ? '' : '&billingReadOnly=1')
        await page.goto(`${ADMIN_URL}/e2e/member-management/index.html?${query}`)
        await page.getByRole('button', { name: 'Invite people', exact: true }).click()
        const dialog = page.getByRole('dialog')
        const email = 'seat-limit@example.test'
        if (otherTeam) await dialog.getByRole('tab', { name: 'Invite by email', exact: true }).click()
        await dialog.locator('#invite-email').fill(email)
        await dialog.getByRole('button', { name: 'Send invitation', exact: true }).click()
        const title = !manageBilling ? 'This invitation wasn’t sent' : reason === 'setup' ? 'Payment method needed' : reason === 'payment' ? 'Complete the seat payment' : 'All seats are in use'
        const alert = dialog.getByRole('alert').filter({ hasText: title })
        await alert.waitFor()
        assert.equal(await dialog.locator('#invite-email').inputValue(), email)
        const review = alert.getByRole('button', { name: 'Open Credits and billing' })
        if (manageBilling) {
          await review.waitFor()
          await settled(page)
          await page.screenshot({ path: resolve(output, `${width}-${reason}${otherTeam ? '-other-team' : ''}-after.png`) })
          await review.click()
          await page.waitForURL('**/admin/billing')
        } else {
          assert.equal(await review.count(), 0)
          assert.doesNotMatch(await alert.innerText(), /card|payment|invoice|declined|expired/i)
        }
      }
      for (const scope of ['organization', 'team']) {
        for (const [reason, manageBilling] of [
          ['payment', true], ['payment', false], ['setup', true], ['setup', false], ['billing', true], ['billing', false],
        ]) {
          await page.goto(`${ADMIN_URL}/e2e/member-management/index.html?scope=${scope}&uoaActive=1&fail=${reason}`
            + (manageBilling ? '' : '&billingReadOnly=1'))
          await page.getByRole('tab', { name: 'Pending invitations', exact: true }).click()
          await page.getByRole('button', { name: 'Open invitation for pending@example.test' }).click()
          const dialog = page.getByRole('dialog')
          await dialog.getByRole('button', { name: 'Resend', exact: true }).click()
          const alert = dialog.getByRole('alert').filter({ hasText:
            !manageBilling ? 'This invitation wasn’t sent' : reason === 'setup' ? 'Payment method needed'
              : reason === 'billing' ? 'Review billing' : 'Complete the seat payment' })
          await alert.waitFor()
          assert.equal(await dialog.getByText('pending@example.test', { exact: true }).count(), 1)
          assert.equal(await page.locator('.card-viewport [role="status"]').count(), 0)
          const review = alert.getByRole('button', { name: 'Open Credits and billing' })
          if (manageBilling) {
            await settled(page)
            await page.screenshot({ path: resolve(output, `${width}-${scope}-resend-${reason}.png`) })
            await review.click()
            await page.waitForURL('**/admin/billing')
            await page.goBack()
            await page.getByRole('tab', { name: 'Pending invitations', exact: true }).click()
            await page.getByRole('button', { name: 'Open invitation for pending@example.test' }).click()
            await page.getByRole('dialog').getByRole('button', { name: 'Resend', exact: true }).waitFor()
          } else {
            assert.equal(await review.count(), 0)
            assert.doesNotMatch(await alert.innerText(), /card|payment|invoice|declined|expired/i)
          }
        }
      }
      assert.deepEqual(errors, [])
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}

console.log('Current-team invitation journeys passed at 1280 and 390 px.')
