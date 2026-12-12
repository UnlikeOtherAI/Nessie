import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createSidebarMenuFixtures } from '../sidebar-menus/fixtures.mjs'

const before = process.env.ADMIN_HOMES_PHASE === 'before'
const phase = before ? 'before' : 'after'
const navigationOnly = process.env.SUPER_USERS_NAV_ONLY === '1'
const dangerOnly = process.env.SUPER_USERS_DANGER_ONLY === '1'
const menuOnly = process.env.SUPER_USERS_MENU_ONLY === '1'
const deniedVisualsOnly = process.env.SUPER_USERS_DENIED_VISUALS_ONLY === '1'
assert.ok(process.env.ADMIN_HOMES_EVIDENCE_DIR, 'Set ADMIN_HOMES_EVIDENCE_DIR outside the checkout')
const output = resolve(process.env.ADMIN_HOMES_EVIDENCE_DIR, phase)
await mkdir(output, { recursive: true })
const id = '33333333-3333-4333-8333-333333333333'
const protectedPaths = ['super-users', 'access-rules', 'announcements', 'pricing', 'models',
  'telemetry', 'skills', `skills/${id}`, `skills/${id}/pages/${id}`, 'health', 'tool-feedback',
  `tool-feedback/${id}`, 'agent-store-review', `agent-store-review/${id}`, 'safeguarding', `safeguarding/${id}`,
  'agent-templates', 'agent-templates/researcher', 'agent-templates/researcher/agents/researcher', 'push', 'debug']
  .map(path => `/admin/advanced/${path}`)
const protectedApiPrefixes = ['/api/v1/billing-platform/platform', '/api/v1/workflows/policy/rules', '/api/v1/billing-platform/ops', '/api/v1/agents/agent-store/review', '/api/v1/identity/safeguarding',
  '/api/v1/agents/agent-templates',
  '/api/model-tiers', '/api/telemetry', '/api/auth/debug-login/admin-issue']
const tool = { id, toolId: 'documents_read', label: 'Read a document', description: 'Read a shared document.',
  source: 'builtin', transport: 'internal', tags: [], status: 'active', builtin: true, grants: [],
  mcpInstanceId: null, managedProductSlug: null, enabled: true, requiresExplicitGrant: false }
const captures = [], refusals = []
const server = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_STORE_E2E_FIXTURE: '1' } })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const dangerRoles = ['uoa-owner', 'uoa-admin', 'uoa-team-admin', 'uoa-member', 'uoa-superuser-member']
    const roles = navigationOnly ? ['superuser', 'superuser-member'] : dangerOnly ? dangerRoles : menuOnly || deniedVisualsOnly ? ['owner']
      : ['superuser', 'superuser-member', 'owner', 'admin', 'member', ...dangerRoles]
    for (const role of roles) {
      if (before && role === 'superuser-member') continue
      const isUoa = role.startsWith('uoa-')
      const organizationRole = isUoa ? role.slice(4) : role
      let liveSuperUser = ['superuser', 'superuser-member'].includes(organizationRole)
      const fixture = createSidebarMenuFixtures({ session: me => ({ ...me,
        ...(isUoa ? { auth: { ...me.auth, providerId: 'unlikeotherai', providerType: 'uoa' },
          uoaTeams: [{ active: true, label: 'Product', teamId: 'uoa-team', organizationId: 'uoa-org',
            avatarTeamId: me.context.teamId }] } : {}),
        user: { ...me.user, superAdmin: liveSuperUser,
          roleIds: [organizationRole === 'superuser' ? 'owner'
            : organizationRole === 'superuser-member' ? 'member' : organizationRole === 'team-admin' ? 'member' : organizationRole] },
      }) })
      const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB',
        viewport: { width, height: 900 } })
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'super-users-fixture')
        localStorage.setItem('nessie.theme', 'daylight')
      })
      const reads = [], errors = []
      await context.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname
        reads.push(path)
        if (path === '/api/v1/identity/themes') return route.fulfill({ json: { data: { themes: [], teamDefault: null,
          organizationDefault: null, effectiveDefault: 'daylight', canManageOrganization: false, canManageTeam: false } } })
        if (path.endsWith('/archive/access')) return route.fulfill({ json: { data: {
          visible: isUoa && ['owner', 'admin', 'team-admin'].includes(organizationRole),
          canArchive: isUoa && ['owner', 'admin'].includes(organizationRole) } } })
        if (path === '/api/v1/integrations/mcp/tools') return route.fulfill({ json: { data: [tool] } })
        return fixture.respond(route)
      })
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      page.setDefaultNavigationTimeout(180_000)
      page.on('pageerror', error => errors.push(String(error)))
      const open = async path => {
        await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
        await page.locator('h1:visible').first().waitFor()
      }
      const capture = async (name, target = page) => {
        await page.mouse.move(0, 0)
        await page.evaluate(async () => {
          await document.fonts.ready
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
          await Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
            .map(a => a.finished.catch(() => {})))
        })
        await target.screenshot({ path: resolve(output, `${width}-${role}-${name}.png`) })
        captures.push({ name, width, role, path: new URL(page.url()).pathname })
      }
      const accountMenu = async () => {
        await open('/channels')
        await page.getByRole('button', { name: 'Account menu', exact: true }).filter({ visible: true }).first().click()
        const menu = page.getByRole('menu', { name: 'Account menu', exact: true })
        await menu.waitFor()
        assert.equal(await menu.getByRole('button', { name: 'One-off login code', exact: true }).count(), before ? 1 : 0)
        await capture('account-menu', menu)
      }
      try {
        if (isUoa) {
          const allowed = ['owner', 'admin', 'team-admin'].includes(organizationRole)
          const canArchive = ['owner', 'admin'].includes(organizationRole)
          if (before) {
            if (role === 'uoa-owner' || role === 'uoa-team-admin') {
              await open('/admin/advanced/danger')
              if (role === 'uoa-owner') await page.getByTestId('team-danger-delete').waitFor()
              else await page.getByText('Sign in to this team with UnlikeOtherAI as an organisation owner or admin to archive it.', { exact: true }).waitFor()
              await capture('danger')
            }
            continue
          }
          if (allowed) {
            await open('/admin')
            await page.getByRole('link', { exact: true, name: 'Advanced' }).first().click()
            if (organizationRole !== 'team-admin') await page.getByText(tool.label, { exact: true }).first().waitFor()
            const tab = page.getByRole('tab', { name: 'Danger', exact: true })
            await tab.or(page.getByRole('button', { name: 'Advanced', exact: true }))
              .filter({ visible: true }).first().waitFor()
            if (await tab.isVisible()) await tab.click()
            else {
              await page.getByRole('button', { name: 'Advanced', exact: true }).click()
              await page.getByRole('option', { name: 'Danger', exact: true }).click()
            }
            if (canArchive) await page.getByTestId('team-danger-delete').waitFor()
            else await page.getByText('Sign in to this team with UnlikeOtherAI as an organisation owner or admin to archive it.', { exact: true }).waitFor()
            assert.equal(new URL(page.url()).searchParams.get('source'), 'danger')
            if (role === 'uoa-owner' || role === 'uoa-team-admin') await capture('danger')
            reads.length = 0
            await page.reload()
            if (canArchive) await page.getByTestId('team-danger-delete').waitFor()
            assert.equal(reads.includes('/api/v1/integrations/mcp/tools'), false)
            if (canArchive) {
              await page.getByTestId('team-danger-delete').click()
              await page.getByRole('button', { name: 'Keep team', exact: true }).click()
              await page.getByRole('dialog').waitFor({ state: 'detached' })
              await page.getByTestId('team-danger-delete').click()
              await page.getByRole('button', { name: 'Yes, continue', exact: true }).click()
              await page.getByRole('dialog', { name: 'Are you really really sure?!', exact: true }).waitFor()
              await page.keyboard.press('Escape')
              await page.getByRole('dialog').waitFor({ state: 'detached' })
            }
          }
          reads.length = 0
          await open('/admin/advanced/tools?source=danger')
          if (canArchive) await page.getByTestId('team-danger-delete').waitFor()
          else {
            await page.getByText('Sign in to this team with UnlikeOtherAI as an organisation owner or admin to archive it.', { exact: true }).waitFor()
            assert.equal(await page.getByTestId('team-danger-delete').count(), 0)
          }
          assert.equal(reads.includes('/api/v1/integrations/mcp/tools'), false)
          assert.equal(reads.some(path => path.includes('/archive') && !path.endsWith('/archive/access')), false)
          assert.deepEqual(errors, [])
          if (!allowed) {
            await open('/admin/advanced/tools')
            assert.equal(await page.getByRole('tab', { name: 'Danger', exact: true }).count(), 0)
            const selector = page.getByRole('button', { name: 'Advanced', exact: true })
            if (await selector.isVisible()) {
              await selector.click()
              assert.equal(await page.getByRole('option', { name: 'Danger', exact: true }).count(), 0)
            }
          }
          if (role === 'uoa-owner') {
            await open('/admin/advanced/danger')
            await page.getByRole('heading', { level: 1, name: 'Page not found', exact: true }).waitFor()
            assert.equal(new URL(page.url()).pathname, '/admin/advanced/danger')
          }
          console.log(width + '/' + role + ': Danger ' + (allowed ? 'available' : 'refused'))
          continue
        }
        if (menuOnly) { await accountMenu(); continue }
        if (deniedVisualsOnly) {
          for (const name of ['access-rules', 'debug']) {
            await open(`/admin/advanced/${name}`)
            if (name === 'debug' && before) await page.getByRole('dialog').waitFor()
            await capture(name === 'access-rules' ? 'direct-url' : `denied-${name}`)
          }
          continue
        }
        if (role === 'superuser-member') {
          await open('/admin')
          await page.getByRole('link', { exact: true, name: 'Advanced' }).first().click()
          await page.getByText('Owner or admin access required', { exact: true }).filter({ visible: true }).waitFor()
          await open('/admin')
          await page.getByRole('link', { exact: true, name: 'Super users' }).first().click()
          await page.getByRole('heading', { level: 1, name: 'Super users', exact: true }).waitFor()
          await page.locator('.admin-section-links a[href="/admin/advanced/access-rules"]').click()
          await page.getByRole('heading', { level: 1, name: 'Access rules', exact: true }).waitFor()
          liveSuperUser = false
          await page.reload()
          await page.getByText('Instance super-admin access required', { exact: true })
            .filter({ visible: true }).first().waitFor()
          continue
        }
        if (role !== 'member') {
          await open('/admin')
          await page.getByRole('link', { exact: true, name: 'Advanced' }).first().click()
          await page.getByText(tool.label, { exact: true }).first().waitFor()
          if (role !== 'admin') await capture('advanced')
          if (before) {
            await page.getByRole('tab', { exact: true, name: 'Advanced' }).click()
            await page.locator('.admin-section-links h2').waitFor()
            if (role !== 'admin') await capture('controls')
            if (role === 'owner') {
              await open('/admin/advanced/access-rules')
              await page.getByRole('heading', { name: 'Access rules', exact: true }).waitFor()
              await capture('direct-url')
            }
            continue
          }
          assert.equal(await page.getByRole('tab', { name: 'Tool registry', exact: true }).count(), 0)
          await open('/admin')
          const entry = page.getByRole('link', { exact: true, name: 'Super users' }).first()
          assert.equal(await entry.count(), role === 'superuser' ? 1 : 0)
          if (role === 'superuser') {
            await entry.click()
            await page.getByRole('heading', { level: 1, name: 'Super users', exact: true }).waitFor()
            await page.locator('.admin-section-links a[href="/admin/advanced/health"]').waitFor()
            await capture('controls')
            await page.reload()
            await page.locator('.admin-section-links a[href="/admin/advanced/access-rules"]').click()
            await page.getByRole('heading', { level: 1, name: 'Access rules', exact: true }).waitFor()
            await page.getByRole('button', { exact: true,
              name: width === 390 ? 'Super users' : 'Back from Access rules' }).click()
            await page.getByRole('heading', { level: 1, name: 'Super users', exact: true }).waitFor()
            await page.locator('.admin-section-links a[href="/admin/advanced/access-rules"]').click()
            await page.goBack()
            await page.getByRole('heading', { level: 1, name: 'Super users', exact: true }).waitFor()
            if (width === 390) await page.getByRole('button', { exact: true, name: 'Back to Admin' }).click()
            else await open('/admin')
            await page.getByRole('link', { exact: true, name: 'Advanced' }).first().waitFor()
            continue
          }
        }
        if (before) continue
        for (const path of protectedPaths) {
          reads.length = 0
          await open(path)
          await page.getByText('Instance super-admin access required', { exact: true })
            .filter({ visible: true }).first().waitFor()
          assert.equal(reads.some(read => protectedApiPrefixes.some(prefix => read.startsWith(prefix))), false,
            `${role} ${path} must not read protected data`)
          assert.equal(await page.locator('.admin-section-links a').count(), 0)
          refusals.push({ width, role, path, requests: [...new Set(reads)] })
          if (role === 'owner') {
            if (path.endsWith('/access-rules')) await capture('direct-url')
            if (path.endsWith('/debug')) await capture('denied-debug')
          }
        }
        assert.deepEqual(errors, [])
        if (role === 'owner') await accountMenu()
        console.log(`${width}/${role}: every protected direct URL refused (${protectedPaths.length})`)
      } catch (error) {
        await capture('failure')
        await writeFile(resolve(output, `${width}-${role}-failure.txt`), `${error}\n${errors.join('\n')}\n${await page.locator('body').innerText()}\n${server.output().slice(-4000)}`)
        throw error
      } finally { await context.close() }
    }
  }
  const reportName = navigationOnly ? 'navigation-report.json' : dangerOnly ? 'danger-report.json' : menuOnly ? 'account-menu-report.json' : deniedVisualsOnly ? 'denied-visuals-report.json'
    : 'super-users-report.json'
  await writeFile(resolve(output, reportName), JSON.stringify({ phase,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim(), captures, refusals,
  }, null, 2))
} finally {
  await browser.close()
  await stopProcess(server)
}
