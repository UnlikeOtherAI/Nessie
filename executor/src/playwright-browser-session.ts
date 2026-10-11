import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { chromium, firefox, webkit, type Browser, type BrowserContext, type Page } from 'playwright'
import { BrowserMcpAuthoritySchema, type BrowserMcpAuthority } from '@nessie/schemas'
import { ensureOwnerOnlyStateDirectory } from './state-security.js'
import { managedBrowserExecutable, type PlaywrightBrowserConfiguration } from './playwright-browser-configuration.js'

type Document = { tabId: string; tabVersion: string; observedAt: number; targets: Set<string> }
export class PlaywrightBrowserSession {
  private owner: string | null = null
  private context: BrowserContext | null = null
  private browser: Browser | null = null
  private documents = new Map<Page, Document>()
  private opening: Promise<BrowserContext> | null = null
  private selected: Page | null = null
  private stopped = false
  constructor(private readonly configuration: PlaywrightBrowserConfiguration, private readonly stateDir: string,
    private readonly dependencies: { connect?: (config: PlaywrightBrowserConfiguration) => Promise<Browser> } = {}) {}

  claim(value: unknown): void {
    const authority: BrowserMcpAuthority = BrowserMcpAuthoritySchema.parse(value)
    const key = createHash('sha256').update(JSON.stringify(authority)).digest('hex')
    if (this.owner && this.owner !== key) throw new Error('BROWSER_BUSY: another person or conversation owns this session.')
    if (this.stopped) throw new Error('BROWSER_STOPPED: observe a new session before continuing.')
    this.owner = key
  }

  async getContext(): Promise<BrowserContext> {
    if (this.context) return this.context
    if (!this.owner || this.stopped) throw new Error('BROWSER_AUTHORITY_REQUIRED')
    this.opening ??= this.open().finally(() => { this.opening = null })
    return this.opening
  }

  private async open(): Promise<BrowserContext> {
    const config = this.configuration
    const engine = config.engine === 'firefox' ? firefox : config.engine === 'webkit' ? webkit : chromium
    let context: BrowserContext
    if (config.mode === 'managed') {
      const profile = await ensureOwnerOnlyStateDirectory(join(this.stateDir, 'browser-profiles', config.handle, this.owner!))
      const binary = managedBrowserExecutable(config)
      if (['chrome', 'msedge'].includes(config.engine) && !binary) {
        throw new Error('BROWSER_NOT_INSTALLED: install the selected browser or choose another installed browser in this computer’s Browsers tab.')
      }
      context = await engine.launchPersistentContext(profile,
        { headless: false, ...(binary ? { executablePath: binary } : {}) })
    } else {
      try {
        this.browser = this.dependencies.connect ? await this.dependencies.connect(config) : config.mode === 'cdp'
          ? await chromium.connectOverCDP(config.endpoint!, { headers: config.headers, timeout: 10_000 })
          : await engine.connect(config.endpoint!, { headers: config.headers, timeout: 10_000 })
        // Never take the attached browser's default context, tabs, cookies or profile.
        context = await this.browser.newContext()
      } catch {
        await this.browser?.close().catch(() => undefined)
        this.browser = null
        throw new Error(config.mode === 'playwright'
          ? 'BROWSER_CONNECTION_FAILED: check the WebSocket endpoint and match its Playwright version to this computer’s bundled client.'
          : 'BROWSER_CONNECTION_FAILED: check that the configured Chromium CDP endpoint allows a new browser context.')
      }
    }
    if (this.stopped) { await context.close(); throw new Error('BROWSER_STOPPED') }
    this.context = context
    context.on('page', page => this.register(page))
    for (const page of context.pages()) this.register(page)
    if (!context.pages().length) this.register(await context.newPage())
    this.selected = context.pages()[0] ?? null
    return context
  }

  private register(page: Page): void {
    if (this.documents.has(page)) return
    const document = { tabId: randomUUID(), tabVersion: randomUUID(), observedAt: 0, targets: new Set<string>() }
    this.documents.set(page, document)
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame()) {
        document.tabVersion = randomUUID(); document.observedAt = 0; document.targets.clear()
      }
    })
    page.on('close', () => { this.documents.delete(page); if (this.selected === page) this.selected = null })
  }

  tabs(): Array<{ tabId: string; tabVersion: string; url: string; title: string; active: boolean }> {
    return [...this.documents].map(([page, document]) => ({
      tabId: document.tabId, tabVersion: document.tabVersion, url: page.url(),
      title: '', active: page === this.selected }))
  }

  resolve(tabId: unknown, tabVersion: unknown, needsObservation: boolean): { page: Page; index: number } {
    const entry = [...this.documents].find(([, document]) =>
      document.tabId === tabId && document.tabVersion === tabVersion)
    if (!entry || entry[0].isClosed()) throw new Error('BROWSER_DOCUMENT_CHANGED: list and observe the exact tab again.')
    if (needsObservation && (!entry[1].observedAt || Date.now() - entry[1].observedAt > 60_000)) {
      throw new Error('BROWSER_OBSERVATION_STALE: observe the tab again before acting.')
    }
    this.selected = entry[0]
    return { page: entry[0], index: this.context!.pages().indexOf(entry[0]) }
  }

  verify(page: Page, version: unknown): void {
    if (this.stopped || this.documents.get(page)?.tabVersion !== version || page.isClosed()) {
      throw new Error('BROWSER_DOCUMENT_CHANGED: refresh the tab; an action may already have had an effect.')
    }
  }
  observed(page: Page, snapshot: string): void {
    const document = this.documents.get(page)
    if (document) {
      document.observedAt = Date.now()
      document.targets = new Set([...snapshot.matchAll(/\[ref=([^\]\s]+)\]/g)].map(match => match[1]!))
    }
  }
  requireObservedTargets(page: Page, args: Record<string, unknown>): void {
    const targets = [args.target, args.startTarget, args.endTarget,
      ...(Array.isArray(args.fields) ? args.fields.map(field => (field as { target?: unknown }).target) : [])]
      .filter(target => target !== undefined)
    if (targets.some(target => typeof target !== 'string' || !this.documents.get(page)?.targets.has(target))) {
      throw new Error('BROWSER_TARGET_NOT_OBSERVED: use an exact element reference from the latest snapshot.')
    }
  }
  invalidate(page: Page): void { const document = this.documents.get(page); if (document) document.observedAt = 0 }
  selectNewPage(): void { this.selected = this.context?.pages().at(-1) ?? null }
  async stop(): Promise<void> {
    this.stopped = true
    await this.opening?.catch(() => undefined)
    await this.context?.close().catch(() => undefined)
    // For connect/connectOverCDP this disconnects our client; it never kills the external browser server.
    await this.browser?.close().catch(() => undefined)
    this.context = null; this.browser = null; this.documents.clear()
  }
}
