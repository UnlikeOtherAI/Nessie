import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

const designId = '10000000-0000-4000-8000-000000000017'
const salesId = '10000000-0000-4000-8000-000000000019'
const output = resolve(REPO_ROOT, 'e2e/screenshots/member-management')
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
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    try {
      for (const [scope, teamId] of [
        ['organization', designId],
        ['team&otherTeam=1', salesId],
      ]) {
        await page.goto(`${ADMIN_URL}/e2e/member-management/index.html?scope=${scope}`)
        await page.getByRole('button', { name: 'Invite people', exact: true }).click()
        const dialog = page.getByRole('dialog')
        if (scope === 'organization') {
          await dialog.getByText('Invite someone to Design by email.', { exact: true }).waitFor()
          assert.equal(await dialog.getByRole('checkbox').count(), 0)
          assert.equal(await dialog.getByText('Items per page', { exact: true }).count(), 0)
        } else {
          await dialog.getByRole('tab', { name: 'Invite by email', exact: true }).click()
        }
        const fileScope = scope === 'organization' ? 'organization' : 'other-team'
        await settled(page)
        await page.screenshot({ path: resolve(output, `${width}-${fileScope}-invite-after.png`) })
        const email = `${fileScope}-${width}@example.test`
        await dialog.getByLabel('Email', { exact: true }).fill(email)
        await dialog.getByRole('button', { name: 'Send invitation', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        const calls = await page.evaluate(() => window.memberManagementCalls)
        const sent = calls.find((call) => call.method === 'POST' && call.body?.email === email)
        assert.ok(sent, `${scope} invitation was sent`)
        if (scope === 'organization') assert.deepEqual(sent.body.teamIds, [teamId])
        else assert.equal(sent.team, teamId)
        await page.getByRole('tab', { name: 'Pending invitations', exact: true }).click()
        await page.getByRole('button', { name: `Open invitation for ${email}` }).waitFor()
        await settled(page)
        await page.screenshot({ path: resolve(output, `${width}-${fileScope}-sent-after.png`) })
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
