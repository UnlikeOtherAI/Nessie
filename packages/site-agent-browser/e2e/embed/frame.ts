import { connectSiteAgentFrame } from '../../src/frame-client.js'
import { readEmbedHello } from '../../src/embed-contract.js'
import type { SiteAgentResult } from '../../src/contract.js'

const installationId = location.pathname.split('/').at(-1)!
const hostOrigin = new URLSearchParams(location.search).get('hostOrigin')!
const fixture = {
  connected: false,
  transport: null as Awaited<ReturnType<typeof connectSiteAgentFrame>> | null,
  last: null as SiteAgentResult | null,
  port: null as MessagePort | null,
  header: null as Record<string, unknown> | null,
  incoming: [] as Record<string, unknown>[],
}
Object.assign(window, { __embedFixture: fixture })
window.addEventListener('message', (event) => {
  const hello = readEmbedHello(event.data)
  if (event.source !== parent || event.origin !== hostOrigin || !hello || !event.ports[0]) return
  fixture.port = event.ports[0]
  fixture.port.addEventListener('message', (message) => {
    fixture.incoming.push(message.data)
    if (message.data.type === 'ready' || message.data.type === 'changed') fixture.header = message.data
  })
})
document.getElementById('authenticate')!.addEventListener('click', async () => {
  sessionStorage.setItem('fixture-auth', 'FRAME_ONLY_AUTH_SENTINEL')
  const transport = await connectSiteAgentFrame({ installationId, hostOrigin })
  fixture.transport = transport
  fixture.connected = true
  document.getElementById('state')!.textContent = 'Test page connected'
})
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !event.defaultPrevented && fixture.transport) {
    event.preventDefault()
    fixture.transport.dismiss()
  }
})
