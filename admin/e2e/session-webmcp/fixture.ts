import { createPageTools, registerPageWebMcp, siteAgentHostRoots } from '@nessie/site-agent-browser'
import { createSitePageMcp } from '../../../packages/site-agent-browser/src/page-mcp'
import { NATIVE_PAGE_TOOL_PREFIX } from '../../../packages/site-agent-browser/src/capability-index'
import { siteAgentCapabilities } from '../../../packages/site-agent-browser/src/capability-registry'
import { activateTeamContent, retireTeamContent } from '../../src/lib/team-content-context'

activateTeamContent({ apiOrigin: location.origin, userId: '33333333-0000-4000-8000-000000000001',
  organizationId: '22222222-0000-4000-8000-000000000001', teamId: '44444444-0000-4000-8000-000000000001' })
// Mount the existing routed Dev screen and its real facade/HTTP fixture, not a second session UI.
await import('../dev/fixture')
const lifetime = new AbortController()
let epoch = crypto.randomUUID()
const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document), epoch: () => epoch,
  onCapabilitiesChanged: () => { epoch = crypto.randomUUID() }, showHelp: () => false, back: () => false })
const mcp = createSitePageMcp({ installationId: 'session-fixture', origin: location.origin, tools,
  lifetime: lifetime.signal, available: () => true })
const registered = registerPageWebMcp(document, tools, () => siteAgentHostRoots(document))
const native = (document as Document & { modelContext?: {
  getTools: () => Promise<{ name: string }[]>
  executeTool: (tool: { name: string }, input: unknown, options: { signal: AbortSignal }) => Promise<string>
} }).modelContext
const nativeOnly = new URLSearchParams(location.search).has('native')
const execute: typeof mcp.call = async (name, args, signal) => {
  if (!nativeOnly) return mcp.call(name, args, signal)
  if (!native?.getTools) throw new Error('Native WebMCP unavailable; no substitute browser API is installed')
  await registered
  const tool = (await native.getTools()).find((entry) => entry.name === `${NATIVE_PAGE_TOOL_PREFIX}${name}`)
  if (!tool) throw new Error('Native page tool unavailable')
  return JSON.parse(await native.executeTool(tool, args, { signal: signal ?? lifetime.signal }))
}
let loseNext = false
let denyView = false
let actionPosts = 0
const fetchFixture = window.fetch
window.fetch = async (input, init) => {
  const path = String(input)
  if (init?.method === 'POST' && path.endsWith('/actions')) actionPosts++
  if (denyView && path.includes('/view?')) return new Response(JSON.stringify({
    error: { code: 'FORBIDDEN', message: 'Fixture session revoked' },
  }), { status: 403, headers: { 'content-type': 'application/json' } })
  const result = await fetchFixture(input, init)
  if (loseNext && init?.method === 'POST' && path.endsWith('/actions')) {
    loseNext = false
    throw new TypeError('Fixture lost response after canonical action admission')
  }
  return result
}
Object.assign(window, { sessionWebMcpFixture: {
  inspect: () => execute('page_inspect', {}), execute, nativeAvailable: Boolean(native?.getTools),
  retireTeam: retireTeamContent,
  // Keep the mounted callback across the synchronous team change. A fresh
  // page inspection after React removes the composer cannot reach it.
  retireWithObservedSend: (input: Record<string, unknown>) => {
    const sends = siteAgentCapabilities(document).flatMap(({ definitions, signal }) =>
      definitions.filter(tool => tool.name === 'coding_session_send').map(tool => ({ tool, signal })))
    const send = sends[0]
    if (!send || sends.length !== 1 || send.signal.aborted) throw new Error('Expected one active session send')
    retireTeamContent()
    return send.tool.execute(input, { signal: send.signal })
  },
  actionPosts: () => actionPosts,
  loseNext: () => { loseNext = true }, denyView: () => { denyView = true },
} })
window.addEventListener('pagehide', () => {
  lifetime.abort(); tools.dispose(); void registered.then((dispose) => dispose())
}, { once: true })
