import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { administrationFixture, ids } from './fixtures.mjs'

const output = resolve(REPO_ROOT, 'e2e/screenshots/organization-admin')
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const nav = new Map()
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  for (const name of ['desktop', 'phone']) {
    for (const role of ['owner', 'admin', 'member']) {
      const fixture = administrationFixture(role)
      const context = await openViewportContext(browser, { name, route: fixture.respond, token: `parity-${role}` })
      const { page, errors } = await context.newPage()
      page.setDefaultTimeout(60_000)
      await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
      try {
        if (role !== 'member') {
          await page.goto(`${ADMIN_URL}/admin/teams/${ids.team}?tab=overrides`, { waitUntil: 'domcontentloaded' })
          const doorway = page.getByRole('link', { name: /Available keys/ })
          await doorway.waitFor()
          // Keys is one page for the organisation and the working team: its doorway names no team.
          assert.equal(await doorway.getAttribute('href'), '/admin/keys')
          await page.screenshot({ path: resolve(output, `${name}-${role}-team-key-doorway.png`) })
          await doorway.click()
        } else {
          await page.goto(`${ADMIN_URL}/admin/keys`, { waitUntil: 'domcontentloaded' })
        }
        await page.getByRole('heading', { name: 'Security', exact: true }).waitFor()
        // Security is one page: no switch between a personal and an organisation copy of it.
        assert.equal(new URL(page.url()).searchParams.get('scope'), null)
        assert.equal(await page.getByRole('combobox', { name: /Scope|Whose/ }).count(), 0, `${name}/${role}: Security has no scope switch`)
        const add = page.getByRole('button', { name: 'Add a key', exact: true })
        await add.waitFor()
        if (role === 'member') {
          // Anybody saves a key of their own, and is told who saves one for more people.
          await add.click()
          const own = page.getByRole('dialog')
          await own.getByText(/Saved as your own secret/).waitFor()
          assert.equal(await own.getByRole('radio').count(), 0)
          await page.screenshot({ path: resolve(output, `${name}-${role}-own-key-form.png`) })
          await own.getByRole('button', { name: 'Cancel', exact: true }).click()
          assert.equal(fixture.writes.length, 0)
        } else {
          if (name === 'desktop') {
            const advanced = page.getByRole('button', { name: /Advanced/ })
            if (await advanced.count()) await advanced.click()
            nav.set(role, await page.locator('[data-menu-part="link"]').evaluateAll((links) =>
              [...new Set(links.map((link) => link.textContent.trim()))].sort()))
            assert.ok(nav.get(role).includes('Security'))
            assert.ok(nav.get(role).includes('Usage + Billing'))
          }
          // Who a key is for is a field of the key: the form opens on the person's own.
          await add.click()
          const dialog = page.getByRole('dialog')
          assert.equal(await dialog.getByRole('radio', { name: 'Only me', exact: true }).getAttribute('aria-checked'), 'true')
          await dialog.getByRole('radio', { name: 'This team', exact: true }).click()
          await dialog.getByPlaceholder('API_KEY').fill('PARITY_TEAM_KEY')
          await dialog.locator('input[type="password"]').fill('parity-fixture-value')
          await page.screenshot({ path: resolve(output, `${name}-${role}-team-key-form.png`) })
          await dialog.getByRole('button', { name: 'Save secret', exact: true }).click()
          await dialog.waitFor({ state: 'hidden' })
          await page.getByText('PARITY_TEAM_KEY', { exact: true }).waitFor()
          assert.deepEqual(fixture.writes[0]?.body, {
            name: 'PARITY_TEAM_KEY', scopeId: ids.team, scopeType: 'team', value: 'parity-fixture-value',
          })
          assert.equal((await page.locator('body').innerText()).includes('parity-fixture-value'), false)
          await page.screenshot({ path: resolve(output, `${name}-${role}-team-key-saved.png`) })
          // A key for the whole organisation is saved from the same page, by the admin as by the owner.
          await page.getByRole('button', { name: 'Add a key', exact: true }).click()
          const organisationDialog = page.getByRole('dialog')
          await organisationDialog.getByRole('radio', { name: /The whole organi[sz]ation/ }).click()
          await organisationDialog.getByPlaceholder('API_KEY').fill('PARITY_ORG_KEY')
          await organisationDialog.locator('input[type="password"]').fill('parity-org-fixture-value')
          await organisationDialog.getByRole('switch', { name: 'Prevent overrides', exact: true }).click()
          await organisationDialog.getByRole('button', { name: 'Save secret', exact: true }).click()
          await organisationDialog.waitFor({ state: 'hidden' })
          await page.getByText('PARITY_ORG_KEY', { exact: true }).waitFor()
          assert.deepEqual(fixture.writes[1]?.body, {
            name: 'PARITY_ORG_KEY', scopeId: ids.org, scopeType: 'organization',
            value: 'parity-org-fixture-value', locked: true,
          })
          await page.screenshot({ path: resolve(output, `${name}-${role}-organisation-key-saved.png`) })
        }
        // The old personal copy's address opens the one page.
        await page.goto(`${ADMIN_URL}/admin/personal/security?tab=devices`, { waitUntil: 'domcontentloaded' })
        await page.waitForURL(/\/admin\/security\?tab=devices$/)
        if (name === 'desktop') {
          // The organisation's parts are tabs of the same page, for the people who run it and nobody else.
          await page.getByRole('tab', { name: 'Access keys', exact: true }).waitFor()
          const tabs = await page.getByRole('tab').evaluateAll((items) => items.map((item) => item.textContent.trim()))
          assert.deepEqual(tabs, role === 'member'
            ? ['Access keys', 'Nessie MCP', 'Active sessions']
            : ['Access keys', 'Nessie MCP', 'Active sessions', 'Single sign-on', 'Audit log'])
        }

        // AI models and Company connections are each one page for the organisation and the working
        // team together: no switch between them, and somebody who may not change them is told whom to ask.
        const writesBefore = fixture.writes.length
        await page.goto(`${ADMIN_URL}/admin/models`, { waitUntil: 'domcontentloaded' })
        await page.getByRole('heading', { name: 'AI models', exact: true }).waitFor()
        await page.getByTestId('models-level-medium').waitFor()
        assert.equal(await page.getByRole('combobox', { name: /Scope|Whose/ }).count(), 0, `${name}/${role}: AI models has no scope switch`)
        if (role === 'member') {
          await page.getByTestId('administrator-contact').getByText(/Ask /).waitFor()
          assert.equal(await page.getByRole('radio').count(), 0)
          assert.equal(await page.locator('main').getByRole('switch').count(), 0)
        } else {
          assert.deepEqual(
            await page.getByTestId('models-residency').getByRole('radio').evaluateAll((radios) => radios.map((radio) => radio.value)),
            ['global', 'us', 'eu'])
          assert.deepEqual(
            await page.getByTestId('models-team-residency').getByRole('radio').evaluateAll((radios) => radios.map((radio) => radio.value)),
            ['follow', 'global', 'us', 'eu'])
          assert.equal(await page.getByTestId('administrator-contact').count(), 0)
        }
        await page.screenshot({ fullPage: true, path: resolve(output, `${name}-${role}-models.png`) })

        await page.goto(`${ADMIN_URL}/admin/connections`, { waitUntil: 'domcontentloaded' })
        await page.getByRole('heading', { name: 'Company connections', exact: true }).waitFor()
        assert.equal(await page.getByRole('combobox', { name: /Scope|Whose/ }).count(), 0, `${name}/${role}: Company connections has no scope switch`)
        if (role === 'member') {
          await page.getByTestId('administrator-contact').getByText(/Only organi[sz]ation owners and admins manage company connections/).waitFor()
          assert.equal(await page.getByText('support@example.test', { exact: true }).count(), 0)
        } else {
          // The working team's account and the whole organisation's, in the one list.
          await page.getByText('support@example.test', { exact: true }).first().waitFor()
          await page.getByText('The company’s cloud browser account', { exact: true }).first().waitFor()
          await page.getByRole('heading', { name: 'Shared mailboxes for Team', exact: true }).waitFor()
        }
        await page.screenshot({ fullPage: true, path: resolve(output, `${name}-${role}-connections.png`) })
        assert.equal(fixture.writes.length, writesBefore, `${name}/${role}: reading the pages writes nothing`)

        assert.deepEqual(errors, [], `${name}/${role}: no application errors`)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
      } catch (error) {
        await page.screenshot({ path: resolve(output, `${name}-${role}-failure.png`) })
        throw error
      } finally { await context.close() }
    }
  }
  for (const source of ['local', 'provider']) {
    for (const name of ['desktop', 'phone']) {
      for (const role of ['owner', 'admin']) {
        const fixture = administrationFixture(role, { source })
        const context = await openViewportContext(browser, { name, route: fixture.respond, token: `ownership-${source}-${role}` })
        const { page, errors } = await context.newPage()
        page.setDefaultTimeout(60_000)
        await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
        try {
          // People opens on the working team's roster, with nothing to choose whose people to show.
          // Whoever administers the organisation gets its whole roster as one more tab.
          await page.goto(`${ADMIN_URL}/admin/people`, { waitUntil: 'domcontentloaded' })
          await page.getByText('Olivia Owner', { exact: true }).first().waitFor()
          assert.equal(new URL(page.url()).searchParams.get('scope'), null)
          assert.equal(await page.getByRole('combobox', { name: /Scope|Whose/ }).count(), 0)
          await page.screenshot({ path: resolve(output, `${name}-${source}-${role}-team-people.png`) })
          if (source === 'provider') {
            // The Overview's waiting-invitations row opens this address: the organisation's invitations.
            await page.goto(`${ADMIN_URL}/admin/people?tab=pending`, { waitUntil: 'domcontentloaded' })
            await page.getByRole('button', { name: 'Open invitation for invited@example.test' }).waitFor()
            await page.getByRole('heading', { name: 'Pending invitations', exact: true }).waitFor()
            assert.ok(fixture.reads.includes('/api/v1/identity/organization/member-invitations'))
            assert.equal(await page.getByRole('switch', { name: 'Show inactive', exact: true }).count(), 0)
            await page.goto(`${ADMIN_URL}/admin/people`, { waitUntil: 'domcontentloaded' })
            await page.getByText('Olivia Owner', { exact: true }).first().waitFor()
          }
          await page.getByRole('tab', { name: /Everyone/ }).click()
          await page.waitForURL(/tab=organisation/)
          await page.getByText('Olivia Owner', { exact: true }).first().waitFor()
          const moreFor = (person) => page.getByRole('button', { name: `More actions for ${person}`, exact: true })
          if (source === 'local') {
            // The owner's own row offers nothing to change; a member's offers their role and,
            // to the owner, the hand-over.
            assert.equal(await page.getByRole('combobox', { name: 'Role for Olivia Owner' }).isEnabled().catch(() => false), false)
            const options = await page.getByRole('combobox', { name: 'Role for Mia Member' }).locator('option').evaluateAll((items) => items.map((item) => item.value))
            assert.deepEqual(options, ['admin', 'member', 'viewer'])
            if (role === 'owner') {
              await moreFor('Mia Member').click()
              await page.getByRole('menuitem', { name: 'Hand over ownership', exact: true }).click()
            } else {
              await moreFor('Mia Member').click()
              assert.equal(await page.getByRole('menuitem', { name: 'Hand over ownership', exact: true }).count(), 0)
              await page.keyboard.press('Escape')
            }
          } else {
            await page.getByRole('button', { name: 'Open Olivia Owner', exact: true }).click()
            const owner = page.getByRole('dialog')
            assert.equal(await owner.getByRole('combobox').count(), 0)
            assert.equal(await owner.getByRole('button', { name: /Deactivate|Remove/ }).count(), 0)
            await owner.getByRole('button', { name: 'Close', exact: true }).last().click()
            await page.getByRole('button', { name: 'Open Mia Member', exact: true }).click()
            const member = page.getByRole('dialog')
            const options = await member.getByLabel(/Organi[sz]ation role/, { exact: true }).locator('option').evaluateAll((items) => items.map((item) => item.value))
            assert.deepEqual(options, ['admin', 'member', 'viewer'])
            if (role === 'owner') await member.getByRole('button', { name: 'Hand over ownership', exact: true }).click()
          }
          if (role === 'admin') {
            assert.equal(await page.getByRole('button', { name: 'Hand over ownership', exact: true }).count(), 0)
          } else {
            const confirm = page.getByRole('dialog', { name: 'Make Mia Member the owner?', exact: true })
            await confirm.waitFor()
            await confirm.getByText('You will become an Admin', { exact: false }).waitFor()
            await page.screenshot({ path: resolve(output, `${name}-${source}-ownership-handover.png`) })
            await confirm.getByRole('button', { name: 'Hand over ownership', exact: true }).click()
            await confirm.waitFor({ state: 'hidden' })
            assert.deepEqual(fixture.writes[0], { method: 'POST', path: '/api/v1/identity/organization/ownership-transfer', body: {
              memberId: source === 'provider' ? `subject-${ids.member}` : ids.member,
            } })
            await page.getByText('Mia Member', { exact: true }).waitFor()
            assert.equal(await page.getByRole('button', { name: 'Hand over ownership', exact: true }).count(), 0)
            if (source === 'local') {
              // The new owner's row is no longer anybody's to change.
              await page.getByRole('combobox', { name: 'Role for Mia Member' }).waitFor({ state: 'detached' })
              assert.equal(await moreFor('Mia Member').count(), 0)
            } else {
              await page.getByRole('button', { name: 'Open Mia Member', exact: true }).click()
              const recipient = page.getByRole('dialog')
              assert.equal(await recipient.getByRole('combobox').count(), 0)
              assert.equal(await recipient.getByRole('button', { name: /Deactivate|Remove/ }).count(), 0)
              await recipient.getByRole('button', { name: 'Close', exact: true }).last().click()
            }
          }
          assert.deepEqual(errors, [], `${name}/${source}/${role}: no errors`)
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false)
          await page.screenshot({ path: resolve(output, `${name}-${source}-${role}-owner-protection.png`) })
        } catch (error) {
          await page.screenshot({ path: resolve(output, `${name}-${source}-${role}-ownership-failure.png`) })
          throw error
        } finally { await context.close() }
      }
    }
  }
  // A role can become stale while the confirmation is open. An authoritative
  // refusal must keep it open, explain the refusal and leave membership alone.
  for (const source of ['local', 'provider']) {
    const fixture = administrationFixture('owner', { source, rejectTransfer: true })
    const context = await openViewportContext(browser, { name: 'phone', route: fixture.respond, token: `stale-${source}` })
    const { page, errors } = await context.newPage()
    await page.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
    try {
      // The organisation's roster is the Everyone tab of People.
      await page.goto(`${ADMIN_URL}/admin/people?tab=organisation`, { waitUntil: 'domcontentloaded' })
      await page.getByText('Mia Member', { exact: true }).first().waitFor()
      const openHandover = async () => {
        if (source === 'provider') {
          await page.getByRole('button', { name: 'Open Mia Member', exact: true }).click()
          await page.getByRole('dialog').getByRole('button', { name: 'Hand over ownership', exact: true }).click()
        } else {
          await page.getByRole('button', { name: 'More actions for Mia Member', exact: true }).click()
          await page.getByRole('menuitem', { name: 'Hand over ownership', exact: true }).click()
        }
      }
      await openHandover()
      const confirm = page.getByRole('dialog', { name: 'Make Mia Member the owner?', exact: true })
      await confirm.getByRole('button', { name: 'Hand over ownership', exact: true }).click()
      await confirm.getByText('You do not have permission to do that.', { exact: true }).waitFor()
      assert.equal(fixture.writes.length, 0)
      assert.deepEqual(errors, [], `${source}: a stale owner refusal is an ordinary form error`)
      await page.screenshot({ path: resolve(output, `phone-${source}-ownership-refused.png`) })
      await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
      await confirm.waitFor({ state: 'hidden' })
      // Membership is left alone: the hand-over is still the owner's to offer.
      if (source === 'provider') {
        assert.ok(await page.getByRole('dialog').getByRole('button', { name: 'Hand over ownership', exact: true }).count() > 0)
      } else {
        await page.getByRole('button', { name: 'More actions for Mia Member', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Hand over ownership', exact: true }).waitFor()
      }
    } finally { await context.close() }
  }
  assert.deepEqual(nav.get('admin'), nav.get('owner'), 'owners and admins have identical administration navigation')
  console.log('Organisation administration: owner and admin navigation, key creation, the single Security, AI models, Company connections and People pages, and ownership hand-over hold at both widths.')
} finally {
  await browser.close()
  await stopProcess(admin)
}
