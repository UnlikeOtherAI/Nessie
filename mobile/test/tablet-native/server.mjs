// LAN-only verification boundary for the real iOS/Android WebView shell.
// Run beside this worktree's Vite dev server; never publish this fixture.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, sep, extname, delimiter } from 'node:path'
import { createNativeClientsFixture } from '../clients-native/fixture.mjs'
import { adminFinance } from './admin-finance.mjs'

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
  ? (await import('../../../admin/e2e/navigation/native-admin-fixtures.mjs')).createNativeAdminFixtures()
  : dev ? (await import('../dev-native/fixture.mjs')).createNativeDevFixture()
  : clients ? createNativeClientsFixture() : projectIcons ? await (await import('../../../admin/e2e/appearance/project-icons-fixture.mjs')).createProjectIconsFixture()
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
const theme = adminFixture && process.env.ADMIN_NATIVE_TAB === 'appearance'
  ? await (await import('../../../admin/e2e/navigation/native-theme-fixtures.mjs')).createNativeThemeFixture()
  : null
if (theme) theme.grants.canManageOrganization = true
const resume = androidChannels && process.env.ANDROID_RESUME_FIXTURE
let directoryDelay = Math.max(0, Math.min(45_000, Number(process.env.ANDROID_DIRECTORY_DELAY_MS) || 0))
const refreshDelay = Math.max(0, Math.min(12_000, Number(process.env.ANDROID_REFRESH_DELAY_MS) || 0))
const launchEvents = []
function recordLaunch(event) {
  launchEvents.push({ event, at: Date.now() })
  if (launchEvents.length > 40) launchEvents.shift()
}
let rotation = 0
let expireNextRead = null
let refreshingReader = null
let documents = 0
const recentRequests = []
const clientStates = []
const chatEvents = []
// The WebView may also read the room during admission. Only observe native
// transport requests so a hosted read cannot count as a Compose receipt.
const transcriptEvents = []
const transcriptDelay = Math.max(0, Math.min(8_000, Number(process.env.ANDROID_TRANSCRIPT_DELAY_MS) || 0))
const clientErrors = []
const vite = process.env.TABLET_NATIVE_VITE_URL || 'http://127.0.0.1:6515'
const staticRoot = process.env.TABLET_NATIVE_ADMIN_DIST ? resolve(process.env.TABLET_NATIVE_ADMIN_DIST) : null
const archiveRoots = (process.env.TABLET_NATIVE_ARCHIVE_DIRS || '').split(delimiter).filter(Boolean).map(path => resolve(path))
const port = Number(process.env.TABLET_NATIVE_PORT || 6517)
const bootstrap = '<script>localStorage.setItem("nessie.admin.token","connected-mail-e2e-token");'
  + `if(location.pathname==="/")history.replaceState(null,"",${JSON.stringify(dev ? '/dev' : androidChannels ? '/channels' : clients ? '/comms' : projectShortcuts
    ? `/projects/${ids.project}/settings` : appearance ? '/settings/appearance?tab=sections'
    : theme ? '/admin/personal/appearance?tab=colours'
    : adminFixture && process.env.ADMIN_NATIVE_TAB === 'workflows'
      ? '/admin/automations?tab=workflows' : '/admin/agents')});`
  + 'const report=console.error.bind(console);console.error=(...args)=>{report(...args);'
  + 'fetch("/__tablet-state",{method:"POST",body:JSON.stringify({error:args.map(a=>a?.stack||String(a)).join(" ").slice(0,4000)})})};'
  + 'window.addEventListener("unhandledrejection",e=>fetch("/__tablet-state",{method:"POST",body:JSON.stringify({rejection:String(e.reason)})}));'
  + 'window.addEventListener("error",e=>fetch("/__tablet-state",{method:"POST",body:JSON.stringify({error:e.message})}));'
  + 'const post=window.ReactNativeWebView.postMessage.bind(window.ReactNativeWebView);'
  + (androidChannels ? 'for(const kind of ["menu-command","menu-presented"])window.addEventListener("nessie:"+kind,'
    + 'e=>fetch("/__tablet-state",{method:"POST",body:JSON.stringify({chat:{kind,revision:e.detail?.revision}})}));' : '')
  + (adminFixture ? 'window.addEventListener("nessie:native-chat-navigation",event=>{'
    + 'if(["ready","back","admin"].includes(event.detail?.id))fetch("/__tablet-state",{method:"POST",body:JSON.stringify({'
    + 'chat:{action:event.detail.id}})})});' : '')
  + 'window.ReactNativeWebView.postMessage=(raw)=>{post(raw);try{const m=JSON.parse(raw);'
  + (adminFixture || androidChannels ? 'if(m.type==="nessie:menu-column")fetch("/__tablet-state",{method:"POST",body:JSON.stringify({'
    + 'chat:{kind:"column",key:m.routeKey,revision:m.revision,bounds:m.bounds,rows:m.model?.entries?.length,retire:!!m.retire}})});'
    + 'if(m.type==="nessie:chat-preview")fetch("/__tablet-state",{method:"POST",body:JSON.stringify({'
    + 'chat:{kind:m.destination?.kind,key:m.destination?.key??m.routeKey,path:m.destination?.address??m.path,grant:!!m.token,admin:!!m.adminScreen,retire:!!m.retire,denied:!!m.denied}})});' : '')
  + (clients ? 'if(m.type==="nessie:chat-preview"&&m.token&&m.path)fetch("/__clients-grant",{method:"POST",'
    + 'body:JSON.stringify({path:m.path,owner:m.owner,routeKey:m.routeKey,generation:m.generation,userId:m.userId,'
    + 'teamId:m.teamId,organizationId:m.organizationId,apiOrigin:m.apiOrigin,'
    + 'fixtureToken:m.token==="connected-mail-e2e-token"})});' : '')
  + 'if(m.type==="nessie:route"||m.type==="nessie:screen-bar"||m.type==="nessie:navigation-tabs")fetch("/__tablet-state",{method:"POST",body:JSON.stringify({message:m})});}catch{}};'
  + 'setInterval(()=>fetch("/__tablet-state",{method:"POST",body:JSON.stringify({path:location.pathname,'
  + 'text:document.body.innerText.slice(0,200),native:window.__nessieNativeShell,'
  + 'viewport:[innerWidth,innerHeight],root:document.getElementById("root").getBoundingClientRect().toJSON(),'
  + 'rail:document.querySelectorAll(".admin-sidebar-rail").length})}),2000);</script>'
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
    if (clients && url.pathname === '/__clients-grant' && incoming.method === 'POST') {
      const chunks = []
      for await (const chunk of incoming) chunks.push(chunk)
      fixtures.recordGrant(JSON.parse(Buffer.concat(chunks).toString('utf8')), url.origin)
      response.writeHead(204).end()
      return
    }
    if (url.pathname === '/__tablet-state') {
      if (incoming.method === 'POST') {
        const chunks = []
        for await (const chunk of incoming) chunks.push(chunk)
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if ((adminFixture || androidChannels) && value.chat) {
          chatEvents.push(value.chat)
          if (chatEvents.length > 40) chatEvents.shift()
        }
        clientStates.push(value)
        if (value.error || value.rejection) clientErrors.push(value)
        if (clientStates.length > 20) clientStates.shift()
      }
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ recentRequests, clientStates, clientErrors,
        ...(adminFixture ? { chatEvents, finance: finance.stats } : {}),
        ...(androidChannels ? { chatEvents, transcriptEvents, launchEvents, rotation, documents } : {}) }))
      return
    }
    if (!androidChannels || url.pathname.startsWith('/api/') || incoming.headers['sec-fetch-dest'] === 'document') {
      recentRequests.push(url.pathname)
    }
    if (recentRequests.length > 30) recentRequests.shift()
    if (resume && incoming.method === 'POST' && url.pathname === '/api/auth/refresh'
      && incoming.headers['x-nessie-session-client'] === 'native-android') {
      recordLaunch('refresh')
      if (refreshDelay) await new Promise(resolve => setTimeout(resolve, refreshDelay))
      if (response.destroyed) return
      const valid = incoming.headers.cookie === 'nessie_refresh=fixture' + rotation
      if (!valid || resume === 'denied') { response.writeHead(401).end(); return }
      const request = { url: () => url.origin + '/api/auth/me', method: () => 'GET',
        postData: () => null, postDataJSON: () => null,
        headers: () => ({ authorization: 'Bearer connected-mail-e2e-token' }) }
      await fixtures.respond({ fulfill: ({ json }) => {
        const me = json.data
        if (resume === 'changed') me.context.teamId = 'another-team'
        if (resume === 'no-dev') me.context.allowedSections = ['channels', 'comms']
        recordLaunch('rotated')
        response.writeHead(200, { 'content-type': 'application/json',
          'set-cookie': 'nessie_refresh=fixture' + (++rotation) + '; Path=/api/auth; HttpOnly; Max-Age=3600' })
        response.end(JSON.stringify({ data: { me, token: 'connected-mail-e2e-token' } }))
      } }, request)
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
      const native = androidChannels && !incoming.headers['sec-fetch-mode'] && !incoming.headers.referer
      const reader = /^\/api\/v1\/comms\/conversations\/[^/]+$/.test(url.pathname)
      if (native && rotation && incoming.method === 'GET'
        && (url.pathname === expireNextRead || (expireNextRead === 'reader' && reader))) {
        if (reader) refreshingReader = url.pathname
        expireNextRead = null
        recordLaunch('expired')
        response.writeHead(401, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }))
        return
      }
      if (native && incoming.method === 'GET' && url.pathname === refreshingReader) {
        refreshingReader = null
        recordLaunch('reader-revalidating')
        if (transcriptDelay) await new Promise(resolve => setTimeout(resolve, transcriptDelay))
        if (response.destroyed) return
        recordLaunch('reader-resumed')
      }
      const directory = native && url.pathname === '/api/v1/messaging/channels'
      if (directory) recordLaunch('directory')
      if (native && /^\/api\/v1\/messaging\/threads\/[^/]+\/(?:messages|read)$/.test(url.pathname)) {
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
      const chunks = []
      for await (const chunk of incoming) chunks.push(chunk)
      const body = Buffer.concat(chunks).toString('utf8')
      const request = { url: () => url.href, method: () => incoming.method,
        headers: () => incoming.headers, postData: () => body,
        postDataJSON: () => body ? JSON.parse(body) : null }
      const fulfill = async ({ status = 200, json, body: output, contentType, headers }) => {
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
        response.end(json !== undefined ? JSON.stringify(json) : output)
      }
      const route = { request: () => request, fulfill }
      if (adminFixture) {
        // The device fixture has no provider accounts. The generic navigation fixture
        // answers some of these requests with an object instead of a model list.
        if (['/api/v1/agents/models', '/api/v1/integrations/tools', '/api/v1/integrations/mcp/tools']
          .includes(url.pathname)) return fulfill({ json: { data: [] } })
        if (url.pathname === '/api/v1/inference/tiers') return fulfill({ json: { data: {
          referenceCredits: null, residency: 'eu', residencySource: 'organisation_default', surchargePercent: 10, tiers: [],
        } } })
      }
      await (finance?.respond(route) ?? theme?.respond(route) ?? workflows?.respond(route) ?? agentDetails?.respond(route)
        ?? fixtures.respond(route, request))
      if (!response.headersSent) route.fulfill({ json: { data: [] } })
      return
    }
    // When timing a deliberately slow document, do not let a previous service
    // worker answer the navigation before the HTTP boundary sees it.
    if (androidChannels && process.env.ANDROID_DOCUMENT_DELAY_MS && url.pathname === '/sw.js') {
      response.writeHead(404).end()
      return
    }
    if (androidChannels && incoming.headers['sec-fetch-dest'] === 'document') {
      recordLaunch('document')
      documents++
      if (resume) response.setHeader('set-cookie',
        'nessie_refresh=fixture' + rotation + '; Path=/api/auth; HttpOnly; Max-Age=3600')
      const delay = Math.min(20_000, Number(process.env.ANDROID_DOCUMENT_DELAY_MS || 0))
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
    }
    if (staticRoot) {
      let target = resolve(staticRoot, '.' + decodeURIComponent(url.pathname))
      if (!target.startsWith(staticRoot + sep) && target !== staticRoot) { response.writeHead(403); response.end(); return }
      let bytes
      try { bytes = await readFile(target) } catch {
        // Keep previously accepted releases available when comparing builds, as hosting does.
        if (url.pathname.startsWith('/.nessie-native-admin/')) {
          for (const root of archiveRoots) {
            const archived = resolve(root, '.' + decodeURIComponent(url.pathname))
            if (!archived.startsWith(root + sep)) continue
            try { bytes = await readFile(archived); break } catch { /* Try the next retained release. */ }
          }
          if (!bytes) { response.writeHead(404); response.end(); return }
        } else {
          target = resolve(staticRoot, 'index.html')
          bytes = await readFile(target)
        }
      }
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
        '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }
      response.setHeader('content-type', types[extname(target)] || 'application/octet-stream')
      const inject = extname(target) === '.html' && !url.pathname.startsWith('/.nessie-native-admin/')
      response.end(inject ? bytes.toString('utf8').replace('</head>', bootstrap + '</head>') : bytes)
      return
    }
    const asset = new URL(vite)
    asset.pathname = url.pathname
    asset.search = url.search
    const upstream = await fetch(asset)
    const headers = Object.fromEntries([...upstream.headers].filter(([name]) =>
      !['content-length', 'content-encoding', 'transfer-encoding'].includes(name)))
    response.writeHead(upstream.status, headers)
    if (headers['content-type']?.includes('text/html')) {
      response.end((await upstream.text()).replace('</head>', bootstrap + '</head>'))
    } else response.end(Buffer.from(await upstream.arrayBuffer()))
  } catch (error) {
    console.error(error)
    if (!response.headersSent) response.writeHead(500)
    response.end('Native tablet fixture failed')
  }
})
const host = clients || dev || adminFixture ? '127.0.0.1' : '0.0.0.0'
server.listen(port, host, () => console.log(`Native tablet fixture: http://${host}:${server.address().port}`))
