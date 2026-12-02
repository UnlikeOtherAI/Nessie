// A loopback-only admin and HTTP fixture for the installed preview app.
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { ADMIN_PORT, ADMIN_ROOT } from '../navigation/lib/config.mjs'
import { channels, createSidebarMenuFixtures, ids, me, reorderMailboxes } from './fixtures.mjs'
import { createSidebarChat } from './native-chat-demo.mjs'

const channel = channels.find(room => room.id === ids.watercooler)
const thread = channel.defaultThreadId
const messagesPath = '/api/threads/' + thread + '/messages'
// The message in General that names an unknown component: open it at `?message=` on its thread.
const FUTURE_MESSAGE_ID = '00000001-0000-4000-8000-000000000401'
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
function message(id, content, component, metadata, createdAt, room = channel) {
  const thread = room.defaultThreadId
  return { id, channelId: room.id, threadId: thread, role: 'assistant', agentId: ids.cto,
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
const approvalRecord = {
  id: gate.approvalId, organizationId: ids.org, projectId: null, teamId: ids.team, channelId: channel.id,
  taskId: null, runId: null, agentId: ids.cto, agentAccessCredentialId: null, requesterId: ids.user,
  action: gate.action, reason: approval.content, context: {}, status: gate.status, resolverId: null,
  resolvedAt: null, resolution: null, resolutionNote: null, requiredApproverRole: null, toolName: null,
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  createdAt: approval.createdAt, updatedAt: approval.createdAt,
}
const update = message('00000001-0000-4000-8000-000000000301', 'Project update',
  'IntegrationResults', { uiCards: [result] }, '2026-11-25T10:00:00Z')
// What the phone writes while a person uses the demo: sends, replies, goals and DeepWater plans. It is the
// Product team's alone; the Billing team gets the API's answer for a thread or research it cannot see.
// General holds one card from a component this phone has no name for. Its graph is well formed, so the
// phone offers Open conversation; the web's catalog does not know the name either and reads the message
// as its text. Watercooler is untouched, so captures of it stay matched.
const general = channels.find(room => room.id === ids.general)
const future = message(FUTURE_MESSAGE_ID, 'A newer Nessie sent a card this app cannot draw yet.', 'FutureWidget', {},
  '2026-11-25T10:02:00Z', general)
const chat = createSidebarChat({ seeds: new Map([[thread, [approval, update]], [general.defaultThreadId, [future]]]) })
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
  localAgentIds: team === ids.team ? [ids.cto, ids.designer] : [],
  session: account => session(account, team),
  unreadMessages: [{ channelId: channel.id, channelLabel: channel.label, unreadCount: 3,
    latestMessage: { content: update.content, createdAt: update.createdAt },
    href: '/channels/' + channel.id + '/threads/' + thread }],
})]))
let favoriteState = null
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
        const authorization = req.headers.authorization
        const selected = authorization === 'Bearer sidebar-menus-fixture'
          ? ids.team : /^Bearer sidebar-menus-fixture\/([\w-]+)$/.exec(authorization ?? '')?.[1]
        const product = selected === ids.team
        const approvalPath = '/api/approvals/' + gate.approvalId
        const approvalRoutes = [approvalPath, approvalPath + '/resolve', messagesPath + '/' + approval.id]
        if (!product && approvalRoutes.includes(url.pathname)) {
          return fulfill({ status: 404, json: { error: { message: 'Approval not found' } } })
        }
        let body = ''
        for await (const chunk of req) body += chunk
        const chatted = chat.handle({ method: req.method, pathname: url.pathname, query: url.searchParams, body,
          headers: req.headers, product })
        if (chatted) return fulfill(chatted)
        if (req.method === 'GET') {
          if (url.pathname === '/api/threads/' + thread) {
            return fulfill({ json: { data: { id: thread, channelId: channel.id } } })
          }
          if (url.pathname === approvalPath) return fulfill({ json: { data: approvalRecord } })
        }
        if (req.method === 'POST' && url.pathname === approvalPath + '/resolve') {
          const { resolution, note } = JSON.parse(body || '{}')
          if (!['approved', 'rejected'].includes(resolution)) {
            return fulfill({ status: 400, json: { error: { message: 'Invalid resolution' } } })
          }
          if (gate.status !== 'pending') {
            return fulfill({ status: 409, json: { error: { message: 'Approval already resolved' } } })
          }
          const now = new Date().toISOString()
          gate.status = resolution
          Object.assign(approvalRecord, { status: resolution, resolverId: ids.user, resolvedAt: now,
            resolution, resolutionNote: note ?? null, updatedAt: now })
          return fulfill({ json: { data: approvalRecord } })
        }
        // The native Channels home signs in on its own: authorize, code exchange, refresh, team switch.
        const nativeSession = (team, status = 200) => {
          res.writeHead(status, { 'Content-Type': 'application/json',
            'Set-Cookie': 'nessie_refresh=native-demo-' + team + '; HttpOnly; Path=/; SameSite=Lax' })
          res.end(JSON.stringify({ data: { token: 'sidebar-menus-fixture/' + team, me: session(me, team) } }))
        }
        if (req.method === 'GET' && url.pathname === '/api/auth/providers/uoa/authorize') {
          const done = new URL(url.searchParams.get('redirectUri'))
          done.searchParams.set('code', 'native-demo-code')
          done.searchParams.set('state', url.searchParams.get('state') ?? '')
          const page = new URL('/api/native-demo/sign-in', 'http://' + req.headers.host)
          page.searchParams.set('to', done.href)
          return fulfill({ json: { data: { authorizeUrl: page.href } } })
        }
        if (req.method === 'GET' && url.pathname === '/api/native-demo/sign-in') {
          res.writeHead(302, { Location: url.searchParams.get('to') })
          res.end()
          return
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/session') {
          const exchange = JSON.parse(body || '{}')
          if (exchange.code !== 'native-demo-code' || !exchange.codeVerifier) {
            return fulfill({ status: 400, json: { error: { message: 'Unknown demo code' } } })
          }
          return nativeSession(ids.team)
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/refresh') {
          const presented = /nessie_refresh=native-demo-([\w-]+)/.exec(req.headers.cookie ?? '')?.[1]
          if (!presented || !teamNames.has(presented)) {
            return fulfill({ status: 401, json: { error: { message: 'No refresh token' } } })
          }
          return nativeSession(presented)
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/uoa/team') {
          const target = JSON.parse(body || '{}')
          if (!teamNames.has(target.teamId)) return fulfill({ status: 403, json: { error: { message: 'Unknown team' } } })
          return nativeSession(target.teamId)
        }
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
        const fixture = fixtures.get(selected) ?? fixtures.get(ids.team)
        // Stars made in the native app stay starred for the life of the demo.
        const favorite = /^\/api\/favorites\/(channel|user|agent|project)\/([0-9a-f-]{36})$/.exec(url.pathname)
        if (url.pathname === '/api/favorites' || favorite) {
          if (!favoriteState) {
            favoriteState = await new Promise(done => fixture.respond({ request: () => ({
              url: () => new URL('/api/favorites', url).href, method: () => 'GET', postDataJSON: () => undefined,
            }), fulfill: ({ json }) => done(json?.data ?? []) }))
          }
          if (favorite) {
            const [, targetType, targetId] = favorite
            const same = item => item.targetType === targetType && item.targetId === targetId
            favoriteState = favoriteState.filter(item => !same(item))
            if (req.method === 'PUT') favoriteState.push({ targetType, targetId, createdAt: new Date().toISOString() })
            res.writeHead(204)
            res.end()
            return
          }
          return fulfill({ json: { data: favoriteState } })
        }
        await fixture.respond({ request: () => ({
          url: () => url.href, method: () => req.method, postDataJSON: () => body ? JSON.parse(body) : undefined,
        }), fulfill }).catch(() => fulfill({ status: 500, json: { error: 'Fixture request failed.' } }))
      })
    },
  }],
})
await server.listen()
server.printUrls()
