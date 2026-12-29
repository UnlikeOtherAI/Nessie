// The API the installed iOS and Android app talks to in its manual journeys: made-up accounts and data,
// answered on this computer's loopback only. How to start it for each journey is in README.md here.
import { createServer } from 'node:http'
import { createNativeClientsFixture } from '../clients-native/fixture.mjs'
import { createLiveProgressFixture } from '../live-progress-native/fixture.mjs'
import { adminFinance } from './admin-finance.mjs'
import { CHANNELS_HOME, channelsHome } from './channels-home.mjs'
import { createNativeSignIn, FIRST_RUN_TOKEN, FIXTURE_BEARER, SIGN_IN_CODE } from './sign-in.mjs'

// Dev's fixture shares the web suite's TypeScript mock data, so start the server with `tsx` for it.
const dev = process.env.DEV_NATIVE_FIXTURE === '1'
const clients = !dev && process.env.CLIENTS_NATIVE_FIXTURE === '1'
const androidChannels = clients && process.env.ANDROID_CHANNELS_FIXTURE === '1'
const projectIcons = process.env.PROJECT_ICONS_NATIVE_FIXTURE === '1'
const appearance = process.env.APPEARANCE_NATIVE_FIXTURE === '1' || projectIcons
const projectShortcuts = !clients && process.env.TABLET_NATIVE_PROJECT_SHORTCUTS === '1'
// Load only the active fixture. Room and client runs do not require the
// desktop navigation fixtures or their generated workspace dependencies.
const { createProjectShortcutFixtures, ids } = projectShortcuts
  ? await import('../../../admin/e2e/navigation/project-shortcut-fixtures.mjs') : {}
const adminFixture = process.env.ADMIN_NATIVE_FIXTURE === '1'
const fixtures = adminFixture
  ? (await import('./native-admin-fixtures.mjs')).createNativeAdminFixtures()
  : dev ? (await import('../dev-native/fixture.mjs')).createNativeDevFixture()
  : clients ? createNativeClientsFixture()
  : projectIcons ? await (await import('../../../admin/e2e/appearance/project-icons-fixture.mjs')).createProjectIconsFixture()
  : projectShortcuts ? createProjectShortcutFixtures({ pinned: [ids.project],
  identity: process.env.TABLET_NATIVE_PROJECT_IDENTITY === 'emoji' ? 'emoji' : 'image' })
  : appearance ? await (await import('../../../admin/e2e/appearance/fixtures.mjs')).createAppearanceFixture()
  : (await import('../../../admin/e2e/navigation/tablet-sidebar-fixtures.mjs')).createTabletNavigationFixtures()
if (!clients && !dev && appearance && !projectIcons) fixtures.preferences[0].navigationSections = { [fixtures.teamId]: ['admin', 'channels', 'comms'] }
const finance = adminFixture ? adminFinance(fixtures) : null
const agentDetails = adminFixture
  ? (await import('../../../admin/e2e/navigation/native-agent-detail-fixtures.mjs')).createAgentDetailFixtures(fixtures)
  : null
const workflows = adminFixture
  ? (await import('../../../admin/e2e/navigation/native-workflow-library.mjs')).createNativeWorkflowLibrary()
  : null
const liveProgress = createLiveProgressFixture()
const theme = adminFixture && process.env.ADMIN_NATIVE_TAB === 'appearance'
  ? await (await import('../../../admin/e2e/navigation/native-theme-fixtures.mjs')).createNativeThemeFixture()
  : null
if (theme) theme.grants.canManageOrganization = true
// The apps wear the account's theme, not the device's. NATIVE_THEME gives the example person one, or `system`.
const themed = person => process.env.NATIVE_THEME
  ? { ...person, user: { ...person.user, preferences: { ...person.user.preferences, theme: process.env.NATIVE_THEME } } }
  : person
const resume = androidChannels && process.env.ANDROID_RESUME_FIXTURE
let directoryDelay = Math.max(0, Math.min(45_000, Number(process.env.ANDROID_DIRECTORY_DELAY_MS) || 0))
const refreshDelay = Math.max(0, Math.min(12_000, Number(process.env.ANDROID_REFRESH_DELAY_MS) || 0))
const launchEvents = []
function recordLaunch(event) {
  launchEvents.push({ event, at: Date.now() })
  if (launchEvents.length > 40) launchEvents.shift()
}
let expireNextRead = null
let refreshingReader = null
const recentRequests = []
const transcriptEvents = []
const transcriptDelay = Math.max(0, Math.min(8_000, Number(process.env.ANDROID_TRANSCRIPT_DELAY_MS) || 0))
const port = Number(process.env.TABLET_NATIVE_PORT || 6517)

/** Asks the active fixture, whose answers are in the form of a Playwright route. */
async function answer(route, request) {
  return liveProgress.respond(route) ?? finance?.respond(route) ?? theme?.respond(route) ?? workflows?.respond(route)
    ?? agentDetails?.respond(route) ?? fixtures.respond(route, request)
}
const recordOf = ({ json, body }) => json ?? JSON.parse(body)
async function readMe() {
  let me
  const request = { url: () => `http://127.0.0.1:${port}/api/auth/me`, method: () => 'GET', postData: () => null,
    postDataJSON: () => null, headers: () => ({ authorization: FIXTURE_BEARER }) }
  await answer({ request: () => request, fulfill: options => { me = structuredClone(recordOf(options).data) } }, request)
  return themed(me)
}
const signIn = createNativeSignIn({
  readMe,
  renewed: me => {
    if (resume === 'changed') me.context.teamId = 'another-team'
    if (resume === 'no-dev') me.context.allowedSections = ['comms']
    return me
  },
  refused: resume === 'denied',
  firstRun: process.env.NATIVE_SIGN_IN === 'first-run',
})
const server = createServer(async (incoming, response) => {
  try {
    const url = new URL(incoming.url || '/', `http://${incoming.headers.host}`)
    if (dev && url.pathname === '/__dev-fixture') {
      const result = fixtures.control(incoming.method, incoming.headers['x-dev-fixture'])
      response.writeHead(result.status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      response.end(JSON.stringify(result.data))
      return
    }
    // Arm one native read after the directory is visible or the inbox is paged.
    const expiry = incoming.headers['x-android-fixture']
    if (resume === 'expire-sheet' && incoming.method === 'POST' && url.pathname === '/__android-expire'
        && ['expire-sheet', 'expire-mail', 'expire-inbox'].includes(expiry)) {
      expireNextRead = expiry === 'expire-inbox' ? 'reader'
        : expiry === 'expire-mail' ? '/api/v1/comms/mail/accounts' : '/api/v1/tasks/projects'
      response.writeHead(204).end()
      return
    }
    if (clients && url.pathname === '/__clients-fixture') {
      const result = fixtures.control(incoming.method, incoming.headers['x-clients-fixture'])
      response.writeHead(result.status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      response.end(JSON.stringify(result.data))
      return
    }
    if (url.pathname === '/__tablet-state') {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ recentRequests, ...signIn.state(),
        ...(adminFixture ? { finance: finance.stats } : {}),
        ...(androidChannels ? { transcriptEvents, launchEvents } : {}) }))
      return
    }
    recentRequests.push(url.pathname)
    if (recentRequests.length > 30) recentRequests.shift()
    const chunks = []
    for await (const chunk of incoming) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('utf8')
    const renewal = incoming.method === 'POST' && url.pathname === '/api/auth/refresh'
    if (renewal) {
      recordLaunch('refresh')
      if (refreshDelay) await new Promise(resolve => setTimeout(resolve, refreshDelay))
      // A renewal the app gave up on must not use its credential.
      if (response.destroyed) return
    }
    const signing = url.pathname === '/__sign-in' || url.pathname.startsWith('/api/auth/') ? await signIn.respond({
      method: incoming.method, url, headers: incoming.headers, body: body ? JSON.parse(body) : {},
    }) : null
    if (signing) {
      if (renewal && signing.status === 200) recordLaunch('rotated')
      response.writeHead(signing.status, {
        'content-type': 'application/json', 'cache-control': 'no-store', ...signing.headers,
      })
      response.end(signing.json ? JSON.stringify(signing.json) : undefined)
      return
    }
    if (url.pathname.startsWith('/api/')) {
      if (process.env.TABLET_NATIVE_PERSON_AVATAR === '1' && /^\/api\/v1\/identity\/users\/[^/]+\/avatar$/.test(url.pathname)) {
        response.writeHead(200, { 'content-type': 'image/svg+xml' })
        response.end('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">'
          + '<rect width="64" height="64" fill="#15803d"/><circle cx="32" cy="24" r="12" fill="#fff"/>'
          + '<path d="M12 64v-6a20 20 0 0140 0v6" fill="#fff"/></svg>')
        return
      }
      const authorization = signIn.bearer(incoming.headers.authorization)
      if (authorization === null) {
        response.writeHead(401, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { code: 'AUTH_REQUIRED', message: 'Authentication required' } }))
        return
      }
      const reader = /^\/api\/v1\/comms\/conversations\/[^/]+$/.test(url.pathname)
      if (incoming.method === 'GET' && expireNextRead
        && (url.pathname === expireNextRead || (expireNextRead === 'reader' && reader))) {
        if (reader) refreshingReader = url.pathname
        expireNextRead = null
        recordLaunch('expired')
        response.writeHead(401, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }))
        return
      }
      if (incoming.method === 'GET' && url.pathname === refreshingReader) {
        refreshingReader = null
        recordLaunch('reader-revalidating')
        if (transcriptDelay) await new Promise(resolve => setTimeout(resolve, transcriptDelay))
        if (response.destroyed) return
        recordLaunch('reader-resumed')
      }
      const combined = incoming.method === 'GET' && url.pathname === CHANNELS_HOME
      const directory = androidChannels && !incoming.headers['x-fixture-part']
        && (combined || url.pathname === '/api/v1/messaging/channels')
      if (directory) recordLaunch('directory')
      if (androidChannels && /^\/api\/v1\/messaging\/threads\/[^/]+\/(?:messages|read)$/.test(url.pathname)) {
        const record = event => {
          transcriptEvents.push({ event, at: Date.now() })
          if (transcriptEvents.length > 40) transcriptEvents.shift()
        }
        if (url.pathname.endsWith('/read') && incoming.method === 'POST') record('receipt')
        if (url.pathname.endsWith('/messages') && incoming.method === 'GET') {
          record('requested')
          if (transcriptDelay) await new Promise(resolve => setTimeout(resolve, transcriptDelay))
          if (response.destroyed) return
          record('answered')
        }
      }
      const request = { url: () => url.href, method: () => incoming.method,
        headers: () => ({ ...incoming.headers, ...(authorization ? { authorization } : {}) }), postData: () => body,
        postDataJSON: () => body ? JSON.parse(body) : null }
      const fulfill = async options => {
        const { status = 200, contentType, headers } = options
        const person = url.pathname.startsWith('/api/auth/me') && status === 200 ? recordOf(options).data : null
        const json = person?.user ? { data: signIn.describe(liveProgress.describe(themed(person))) } : options.json
        response.writeHead(status, { 'content-type': contentType || 'application/json', ...headers })
        if (directory && directoryDelay && status === 200) {
          // Hold the first live directory beyond the mount deadline without triggering
          // the socket idle timeout. Whitespace is legal before the JSON document.
          let remaining = directoryDelay
          directoryDelay = 0
          while (remaining > 0) {
            response.write(' ')
            const step = Math.min(4000, remaining)
            await new Promise(resolve => setTimeout(resolve, step))
            if (response.destroyed) return
            remaining -= step
          }
          recordLaunch('directory-resumed')
        }
        response.end(json !== undefined ? JSON.stringify(json) : options.body)
      }
      const route = { request: () => request, fulfill }
      if (combined) {
        const data = await channelsHome(`http://127.0.0.1:${server.address().port}`, incoming.headers.authorization)
        return fulfill({ json: { data } })
      }
      if (adminFixture) {
        // The device fixture has no provider accounts. The generic navigation fixture
        // answers some of these requests with an object instead of a model list.
        if (['/api/v1/agents/models', '/api/v1/integrations/tools', '/api/v1/integrations/mcp/tools']
          .includes(url.pathname)) return fulfill({ json: { data: [] } })
        if (url.pathname === '/api/v1/inference/tiers') return fulfill({ json: { data: {
          referenceCredits: null, residency: 'eu', residencySource: 'organisation_default', surchargePercent: 10, tiers: [],
        } } })
      }
      await answer(route, request)
      if (!response.headersSent) route.fulfill({ json: { data: [] } })
      return
    }
    response.writeHead(404).end()
  } catch (error) {
    console.error(error)
    if (!response.headersSent) response.writeHead(500)
    response.end('Native tablet fixture failed')
  }
})
// The app sends a credential over plain HTTP to this computer only (`SessionWire.swift`).
server.listen(port, '127.0.0.1', () => {
  console.log(`Native tablet fixture: http://127.0.0.1:${server.address().port}`)
  console.log(`One-off login code: ${SIGN_IN_CODE}`)
  if (process.env.NATIVE_SIGN_IN === 'first-run') console.log(`Bootstrap token: ${FIRST_RUN_TOKEN}`)
})
