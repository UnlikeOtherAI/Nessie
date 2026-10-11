import { createConnection } from '@playwright/mcp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { join } from 'node:path'
import { PlaywrightBrowserConfigurationSchema, type PlaywrightBrowserConfiguration } from './playwright-browser-configuration.js'
import { PlaywrightBrowserSession } from './playwright-browser-session.js'

const OFFERED = new Set(['browser_tabs', 'browser_navigate', 'browser_navigate_back', 'browser_snapshot',
  'browser_click', 'browser_type', 'browser_fill_form', 'browser_select_option', 'browser_press_key',
  'browser_hover', 'browser_drag', 'browser_wait_for', 'browser_take_screenshot', 'browser_close'])
const MUTATIONS = new Set(['browser_click', 'browser_type', 'browser_fill_form', 'browser_select_option',
  'browser_press_key', 'browser_hover', 'browser_drag'])
const failure = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] })

/** Adapter-owned contexts and document fences surround the pinned official MCP catalog. */
export const createPlaywrightBrowserMcp = async (configuration: PlaywrightBrowserConfiguration, stateDir: string) => {
  const owned = new PlaywrightBrowserSession(configuration, stateDir)
  const upstream = await createConnection({ webmcp: false, codegen: 'none', imageResponses: 'allow',
    outputDir: join(stateDir, 'browser-artifacts', configuration.handle),
    timeouts: { action: 5000, navigation: 10_000 }, capabilities: ['core'] }, () => owned.getContext())
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await upstream.connect(serverTransport)
  const client = new Client({ name: 'nessie-browser-adapter', version: '1' })
  await client.connect(clientTransport)
  const tools = (await client.listTools()).tools.filter(tool => OFFERED.has(tool.name)).map(tool => {
    const unbound = tool.name === 'browser_tabs' || tool.name === 'browser_close'
    const { filename, index, ...properties } = tool.inputSchema.properties ?? {}
    void filename
    if (tool.name !== 'browser_tabs' && index) properties.index = index
    if (tool.name === 'browser_tabs') properties.action = { type: 'string', enum: ['list', 'new'] }
    return { ...tool, description: `${tool.description ?? ''} ${unbound ? ''
      : 'Use the exact tabId and tabVersion from this browser’s latest result. Observe before acting.'}`,
    inputSchema: { ...tool.inputSchema, properties: { ...properties,
      ...(unbound ? {} : { tabId: { type: 'string' }, tabVersion: { type: 'string' } }) },
    required: [...(tool.inputSchema.required ?? []), ...(unbound ? [] : ['tabId', 'tabVersion'])] } }
  })
  const server = new Server({ name: 'nessie-playwright-browser', version: '1' }, { capabilities: { tools: {} } })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
  server.setRequestHandler(CallToolRequestSchema, async request => {
    if (!OFFERED.has(request.params.name)) return failure('BROWSER_TOOL_UNAVAILABLE: use this browser’s advertised catalog.')
    try {
      owned.claim(request.params._meta?.['nessie/browserAuthority'])
      const name = request.params.name
      const { tabId, tabVersion, ...args } = request.params.arguments ?? {}
      if ('filename' in args) return failure('BROWSER_ARGUMENTS_INVALID: output paths are not supported.')
      if (name === 'browser_close') { await owned.stop(); return { content: [{ type: 'text', text: 'Browser session stopped.' }] } }
      await owned.getContext()
      if (name === 'browser_tabs') {
        if (args.action === 'close' || args.action === 'select') {
          return failure('BROWSER_ARGUMENTS_INVALID: act through the exact tabId and document version; tab indexes are not stable identities.')
        }
        if (args.action === 'new') {
          if (typeof args.url !== 'string' || !webUrl(args.url)) return failure('BROWSER_URL_INVALID: use an HTTP or HTTPS URL without credentials.')
          const result = await client.callTool({ name, arguments: args })
          if (result.isError) return failure('BROWSER_OPEN_FAILED: reconcile the browser before repeating the action.')
          owned.selectNewPage()
        } else if (args.action !== 'list') return failure('BROWSER_ARGUMENTS_INVALID: list tabs or open a new tab.')
        return references(owned)
      }
      if (name === 'browser_navigate' && !webUrl(args.url)) return failure('BROWSER_URL_INVALID: use an HTTP or HTTPS URL without credentials.')
      const selected = owned.resolve(tabId, tabVersion, MUTATIONS.has(name))
      await client.callTool({ name: 'browser_tabs', arguments: { action: 'select', index: selected.index } })
      owned.verify(selected.page, tabVersion)
      if (MUTATIONS.has(name)) owned.requireObservedTargets(selected.page, args)
      if (MUTATIONS.has(name)) owned.invalidate(selected.page)
      const result = await client.callTool({ name, arguments: args })
      if (result.isError) return failure('BROWSER_ACTION_FAILED: observe the tab again; an action may already have had an effect.')
      if (name === 'browser_snapshot') {
        owned.verify(selected.page, tabVersion)
        owned.observed(selected.page, (result.content as Array<{ text?: string }>).map(item => item.text ?? '').join('\n'))
      }
      return { ...result, content: [...(result.content as Array<{ type: 'text'; text: string }>),
        { type: 'text', text: `Current browser references: ${JSON.stringify(owned.tabs())}` }] }
    } catch (error) {
      const message = error instanceof Error && error.message.startsWith('BROWSER_') ? error.message
        : 'BROWSER_UNAVAILABLE: check the browser’s local setup. Connection details remain on the computer.'
      return failure(message)
    }
  })
  const close = async () => { await owned.stop(); await client.close(); await upstream.close() }
  server.onclose = () => { void close() }
  return { server, close }
}
const references = (owned: PlaywrightBrowserSession) => ({ content: [
  { type: 'text' as const, text: JSON.stringify({ tabs: owned.tabs() }) },
] })
const webUrl = (value: unknown): boolean => {
  if (typeof value !== 'string' || value.length > 8000 || /[\x00-\x20]/.test(value)) return false
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password }
  catch { return false }
}
export const servePlaywrightBrowserMcp = async (): Promise<void> => {
  const configuration = PlaywrightBrowserConfigurationSchema.parse(JSON.parse(process.env.NESSIE_BROWSER_CONFIGURATION ?? 'null'))
  const stateDir = process.env.NESSIE_BROWSER_STATE_DIR
  if (!stateDir) throw new Error('Browser state directory is unavailable.')
  const adapter = await createPlaywrightBrowserMcp(configuration, stateDir)
  process.once('SIGTERM', () => { void adapter.close().finally(() => process.exit(0)) })
  process.once('SIGINT', () => { void adapter.close().finally(() => process.exit(0)) })
  await adapter.server.connect(new StdioServerTransport())
}
