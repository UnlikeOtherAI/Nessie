// A loopback-only admin and HTTP fixture for the installed preview app.
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { ADMIN_PORT, ADMIN_ROOT } from '../navigation/lib/config.mjs'
import { channels, createSidebarMenuFixtures, ids, me, reorderMailboxes } from './fixtures.mjs'

const channel = channels.find(room => room.id === ids.watercooler)
const thread = channel.defaultThreadId
const messagesPath = '/api/threads/' + thread + '/messages'
const basic = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'
const gate = {
  approvalId: '00000001-0000-4000-8000-000000000303', action: 'knowledge.page.publish', status: 'pending',
}
const result = {
  version: '1.0', createSurface: { surfaceId: 'demo-result', catalogId: basic,
    components: [
      { id: 'root', component: 'Column', children: ['summary'] },
      { id: 'summary', component: 'Text', text: { '@path': '/summary' } },
    ], dataModel: { summary: 'The native A2UI card rendered.' } },
}
function message(id, content, component, metadata, createdAt) {
  return { id, channelId: channel.id, threadId: thread, role: 'assistant', agentId: ids.cto,
    content, createdAt, attachmentCount: 0, metadata, chatSurface: { version: '1.0', createSurface: {
      catalogId: 'nessie.works:chat/v1', surfaceId: 'message/' + id,
      components: [
        { id: 'root', component: 'Column', '@catalogId': basic, children: [component] },
        { id: component, component, source: { '@path': '/source' } },
      ], dataModel: { source: { threadId: thread, messageId: id } },
    } } }
}
const approval = message('00000001-0000-4000-8000-000000000302', 'Publish the meeting notes?',
  'Approval', { approvalGate: gate }, '2026-11-25T10:01:00Z')
const update = message('00000001-0000-4000-8000-000000000301', 'Project update',
  'IntegrationResults', { uiCards: [result] }, '2026-11-25T10:00:00Z')
// Two real membership rows exercise the same session rotation used by a local installation.
const teamNames = new Map([[ids.team, 'Product'], [ids.billingTeam, 'Billing']])
const invite = { inviteId: 'design-invite', teamId: 'design', organizationId: ids.org,
  interface: 'work', teamName: 'Design', orgName: 'Example Studio', invitedBy: 'Alex Example' }
const session = (account, selectedTeam) => ({ ...account, user: { ...account.user, superAdmin: true },
  context: { ...account.context, teamId: selectedTeam },
  memberships: [{ organizationId: ids.org, organizationName: 'Example Studio', role: 'owner',
    projects: [{ projectId: ids.delivery, projectName: 'Delivery',
      teams: [...teamNames].map(([teamId, teamName]) => ({ teamId, teamName, interface: 'work' })) }] }],
  uoaPendingInvites: [invite],
})
const fixtures = new Map([...teamNames.keys()].map(team => [team, createSidebarMenuFixtures({
  mailboxes: reorderMailboxes,
  session: account => session(account, team),
  unreadMessages: [{ channelId: channel.id, channelLabel: channel.label, unreadCount: 3,
    latestMessage: { content: update.content, createdAt: update.createdAt },
    href: '/channels/' + channel.id + '/threads/' + thread }],
})]))
const server = await createServer({
  root: ADMIN_ROOT, configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
  cacheDir: resolve(ADMIN_ROOT, 'node_modules/.vite-interface-demo'),
  optimizeDeps: { entries: ['index.html'] },
  // A verification build can regenerate workspace libraries while a phone is navigating.
  server: { host: '127.0.0.1', port: ADMIN_PORT, strictPort: true, watch: null, hmr: false },
  plugins: [{
    name: 'native-interface-fixture', enforce: 'pre',
    transformIndexHtml: () => [{ tag: 'script', injectTo: 'head-prepend',
      children: "if (!localStorage.getItem('nessie.admin.token')) localStorage.setItem('nessie.admin.token','sidebar-menus-fixture')" }],
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://127.0.0.1')
        if (url.pathname === '/health') { res.end('ok'); return }
        if (!url.pathname.startsWith('/api/')) return next()
        const fulfill = ({ json, body, status = 200, contentType = 'application/json' }) => {
          res.writeHead(status, { 'Content-Type': contentType })
          res.end(json === undefined ? body ?? '' : JSON.stringify(json))
        }
        if (req.method === 'GET') {
          if (url.pathname === messagesPath) return fulfill({ json: {
            data: url.searchParams.has('rootMessageId') ? [] : [approval, update], meta: { hasMore: false, nextCursor: null, prevCursor: null },
          } })
          if (url.pathname === messagesPath + '/' + approval.id) {
            return fulfill({ json: { data: { message: approval } } })
          }
          if (url.pathname === '/api/threads/' + thread) {
            return fulfill({ json: { data: { id: thread, channelId: channel.id } } })
          }
          if (url.pathname === '/api/approvals/' + gate.approvalId) return fulfill({ json: { data: {
            id: gate.approvalId, status: gate.status, action: gate.action, context: {}, requestedBy: ids.user,
          } } })
        }
        if (url.pathname === '/api/approvals/' + gate.approvalId + '/resolve') {
          return fulfill({ status: 409, json: { error: 'This demo approval stays pending.' } })
        }
        let body = ''
        for await (const chunk of req) body += chunk
        if (req.method === 'POST' && url.pathname === '/api/auth/switch-context') {
          const target = JSON.parse(body)
          if (!teamNames.has(target.teamId) || target.projectId !== ids.delivery || target.organizationId !== ids.org) {
            return fulfill({ status: 403, json: { error: 'Unknown demo team' } })
          }
          return fulfill({ json: { data: { token: 'sidebar-menus-fixture/' + target.teamId, me: session(me, target.teamId) } } })
        }
        if (req.method === 'POST' && url.pathname === '/api/team/invitations/' + invite.inviteId + '/accept') {
          return fulfill({ status: 409, json: { error: 'The demo invitation has expired.' } })
        }
        const selected = req.headers.authorization?.replace(/^Bearer sidebar-menus-fixture\//, '')
        const fixture = fixtures.get(selected) ?? fixtures.get(ids.team)
        await fixture.respond({ request: () => ({
          url: () => url.href, method: () => req.method, postDataJSON: () => body ? JSON.parse(body) : undefined,
        }), fulfill }).catch(() => fulfill({ status: 500, json: { error: 'Fixture request failed.' } }))
      })
    },
  }],
})
await server.listen()
server.printUrls()
