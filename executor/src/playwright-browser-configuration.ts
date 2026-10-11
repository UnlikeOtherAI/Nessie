import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { ExecutorBrowserTargetFactsSchema, type ExecutorBrowserTargetFacts } from '@nessie/schemas'
import type { ExecutorLocalMcpServer } from './mcp-servers.js'

export const PLAYWRIGHT_MCP_VERSION = '0.0.83'
export const PLAYWRIGHT_VERSION = '1.64.0-alpha-1790635538000'
const Endpoint = z.string().min(1).max(4096).superRefine((value, ctx) => {
  try {
    const url = new URL(value)
    if (!['ws:', 'wss:', 'http:', 'https:'].includes(url.protocol) || url.username || url.password
      || url.hash || /[\x00-\x20]/.test(value)) throw new Error()
  } catch { ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Use a browser endpoint without URL credentials.' }) }
})
export const PlaywrightBrowserConfigurationSchema = ExecutorBrowserTargetFactsSchema.innerType().extend({
  endpoint: Endpoint.optional(),
  headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,80}$/), z.string().max(4096).regex(/^[^\r\n\0]*$/))
    .refine(value => Object.keys(value).length <= 16).optional(),
  executablePath: z.string().max(4096).refine(value => isAbsolute(value) && !value.includes('\0')).optional(),
}).strict().superRefine((value, ctx) => {
  if ((value.mode === 'managed') !== (value.endpoint === undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Choose a managed browser or provide its connection endpoint.' })
  }
  if (value.mode === 'playwright' && value.endpoint && !['ws:', 'wss:'].includes(new URL(value.endpoint).protocol)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A Playwright browser server needs its WebSocket endpoint.' })
  }
  if (value.mode === 'cdp' && !['chrome', 'msedge', 'chromium'].includes(value.engine)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'CDP supports Chromium browsers only.' })
  }
  if (value.mode !== 'managed' && value.executablePath) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'An attached browser does not use a local executable.' })
  }
  if (value.mode === 'managed' && value.headers) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Connection headers apply only to an attached browser endpoint.' })
  }
})
export type PlaywrightBrowserConfiguration = z.infer<typeof PlaywrightBrowserConfigurationSchema>
export const parsePlaywrightBrowsers = (value: unknown): PlaywrightBrowserConfiguration[] => {
  const parsed = z.array(PlaywrightBrowserConfigurationSchema).max(8).parse(value)
  if (new Set(parsed.map(browser => browser.handle)).size !== parsed.length) throw new Error('Each browser is named once.')
  return parsed
}
export const browserFacts = (server: ExecutorLocalMcpServer): ExecutorBrowserTargetFacts | undefined => {
  const browser = server.browser
  return browser ? ExecutorBrowserTargetFactsSchema.parse({ handle: browser.handle, label: browser.label,
    mode: browser.mode, engine: browser.engine, localExtraction: false }) : undefined
}

/** Generated entries replace only our own entries; arbitrary owner commands remain untouched. */
export const withConfiguredPlaywrightBrowsers = (servers: readonly ExecutorLocalMcpServer[], value: unknown):
ExecutorLocalMcpServer[] => {
  const browsers = parsePlaywrightBrowsers(value)
  const ordinary = servers.filter(server => !server.browser)
  const entries = browsers.map(browser => ({ name: browser.handle, browser,
    command: [process.execPath, process.argv[1]!, 'serve-playwright-browser-mcp'] }))
  if (entries.some(entry => ordinary.some(server => server.name === entry.name))) {
    throw new Error('That browser name is already used by a local program.')
  }
  return [...ordinary, ...entries]
}

export const managedBrowserExecutable = (browser: PlaywrightBrowserConfiguration): string | undefined => {
  if (browser.executablePath) {
    if (!existsSync(browser.executablePath)) {
      throw new Error('BROWSER_NOT_INSTALLED: the configured browser executable is missing. Correct its path on this computer.')
    }
    return browser.executablePath
  }
  const engine = browser.engine
  const locations = process.platform === 'win32'
    ? engine === 'chrome' ? [`${process.env.PROGRAMFILES}/Google/Chrome/Application/chrome.exe`,
      `${process.env['PROGRAMFILES(X86)']}/Google/Chrome/Application/chrome.exe`,
      `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`]
      : engine === 'msedge' ? [`${process.env['PROGRAMFILES(X86)']}/Microsoft/Edge/Application/msedge.exe`,
        `${process.env.PROGRAMFILES}/Microsoft/Edge/Application/msedge.exe`] : []
    : process.platform === 'darwin'
      ? engine === 'chrome' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
        : engine === 'msedge' ? ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'] : []
      : engine === 'chrome' ? ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable']
        : engine === 'msedge' ? ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'] : []
  return locations.find(path => existsSync(path))
}
