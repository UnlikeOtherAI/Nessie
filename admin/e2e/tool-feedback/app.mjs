import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'

/** Real router.tsx and shell, with isolated transport responses (no provider billing). */
export const verifyApp = async (directory) => {
  const browser = await launchBrowser()
  const id = (n) => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const report = { id: id(1), organizationId: id(2), teamId: id(3), userId: id(5), agentId: id(4), runId: id(6),
    voiceSessionId: null, title: 'Connection procedure omitted the next step', expected: 'Name the connection procedure.',
    discovered: 'Use the app connection request after discovery.', effort: 'Four extra tool lookups.', tools: ['app_search'],
    suggestedFix: undefined, embeddingStatus: 'indexed', embeddingModel: 'fixture', similarity: null, createdAt: '2026-10-12T10:00:00Z' }
  try {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB', reducedMotion: 'reduce' })
      await context.addInitScript(() => {
        localStorage.setItem('nessie.admin.token', 'feedback-app-eval')
        localStorage.setItem('nessie.admin.token-mode', JSON.stringify({ mode: 'imported', token: 'feedback-app-eval' }))
      })
      let superAdmin = true
      const reads = []
      await context.routeWebSocket('**/api/v1/messaging/activity*', (socket) => socket.onMessage(() => {}))
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        let data = undefined
        if (['/api/v1/tasks/projects','/api/v1/identity/teams','/api/v1/messaging/channels','/api/v1/agents','/api/v1/identity/users','/api/v1/messaging/favorites','/api/v1/identity/presence','/api/v1/agents/all','/api/v1/integrations/products','/api/v1/workflows/workflow-runs','/api/auth/providers','/api/auth/accounts','/api/v1/messaging/alerts','/api/v1/integrations/mcp/tools'].includes(path)) data = []
        if (path === '/api/auth/accounts') data = {accounts: []}
        if (path === '/api/v1/billing-platform/news') data = { articles: [], unreadCount: 0, notificationsMuted: false }
        if (path === '/api/v1/billing-platform/announcements/banner' || path === '/api/v1/messaging/personal-assistant') data = null
        if (path.startsWith('/api/v1/identity/users/') && path.endsWith('/avatar')) return route.fulfill({status:204})
        if (path === '/api/auth/me' || path === '/api/auth/me/preferences') data = {
          auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
          context: { bootstrapMode: false, organizationId: id(2), teamId: id(3), projectId: null, channelId: null },
          session: { issuedAt: '2026-10-12T00:00:00Z', sessionId: id(9) },
          user: { id: id(5), displayName: 'Fixture', email: 'fixture@example.test', roleIds: ['owner'], superAdmin },
        }
        if (path === '/api/v1/identity/organizations/current') data = { id: id(2), name: 'Fixture',
          administration: { status: 'allowed' }, settings: {} }
        if (path === '/api/hosts/resolve') data = null
        if (path === '/api/v1/messaging/alerts/summary') data = { assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 }, unreadCount: 0 }
        if (path === '/api/v1/messaging/direct-messages/unread') data = { items: [] }
        if (path === '/api/v1/messaging/threads/activity') data = { items: [], hasMore: false, nextCursor: null, unreadTotal: 0 }
        if (path === '/api/v1/identity/themes') data = { themes: [], organizationDefault: null, teamDefault: null, effectiveDefault: 'dark', canManageOrganization: false, canManageTeam: false }
        if (['/api/v1/identity/presence/heartbeat','/api/v1/identity/push-surfaces/heartbeat'].includes(path)) data = {}
        if (path === '/api/v1/messaging/alerts/presence') data = []
        if (path === '/api/v1/messaging/events/stream') return route.fulfill({body:'',contentType:'text/event-stream'})
        if (path === '/api/v1/billing-platform/billing/capability') data = { canManageBilling: false }
        if (path === '/api/v1/billing-platform/ops/tool-feedback') { reads.push(path); data = { reports: [report], total: 1, semanticAvailable: true } }
        if (path === `/api/v1/billing-platform/ops/tool-feedback/${report.id}`) { reads.push(path); data = report }
        if (data === undefined) { console.log('Unmatched shell request',route.request().method(),path); return route.fulfill({status:404,json:{error:{code:'NOT_IN_FIXTURE',message:'Endpoint outside this evaluation'}}}) }
        await route.fulfill({ json: { data } })
      })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.setDefaultTimeout(60_000)
      console.log('Opening actual app',width)
      await page.goto(`${ADMIN_URL}/admin/advanced/super-users`, { timeout: 180_000, waitUntil: 'domcontentloaded' })
      await page.getByRole('link', { name: 'System tool feedback', exact: true }).first().click().catch(async(error)=>{
        await page.screenshot({path:resolve(directory,`app-failure-${width}.png`),fullPage:true})
        console.log('App failure',errors,await page.locator('body').innerText()); throw error
      })
      await page.getByTestId('tool-feedback-list').getByText(report.title, { exact: true }).waitFor({timeout:15000}).catch(async(error)=>{
        await page.screenshot({path:resolve(directory,`app-list-failure-${width}.png`),fullPage:true})
        console.log('List failure',page.url(),reads,errors,await page.locator('body').innerText());throw error
      })
      await page.screenshot({ path: resolve(directory, `app-list-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: `Open report: ${report.title}`, exact: true }).click()
      await page.getByTestId('tool-feedback-detail').getByText(report.userId, { exact: true }).waitFor()
      assert.equal(new URL(page.url()).pathname, `/admin/advanced/tool-feedback/${report.id}`)
      await page.screenshot({ path: resolve(directory, `app-detail-${width}.png`), fullPage: true })
      await page.reload()
      await page.getByTestId('tool-feedback-detail').getByText(report.title, { exact: true }).waitFor()
      await page.getByRole('button', { name: /Back|System tool feedback/ }).and(page.locator('button:enabled')).first().click()
      await page.getByTestId('tool-feedback-list').waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      superAdmin = false
      reads.length = 0
      await page.goto(`${ADMIN_URL}/admin/advanced/tool-feedback/${report.id}`)
      await page.getByTestId('tool-feedback-detail').getByText('Only installation superusers can read these reports.', { exact: true }).waitFor()
      assert.equal(await page.getByRole('link', { name: 'System tool feedback', exact: true }).count(), 0)
      assert.deepEqual(reads, [])
      await page.screenshot({ path: resolve(directory, `app-denied-${width}.png`), fullPage: true })
      assert.deepEqual(errors, [])
      await context.close()
    }
    console.log('Actual app lazy router, shell doorway, detail/reload/back and owner denial verified.')
  } finally { await browser.close() }
}
