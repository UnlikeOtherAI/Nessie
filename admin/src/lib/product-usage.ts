/** Optional product counts. No identifiers, URLs, titles, content or arbitrary parameters. */
export const USAGE_AREAS = ['channels', 'comms', 'projects', 'dev', 'knowledge', 'admin', 'search'] as const
export type UsageArea = typeof USAGE_AREAS[number]
export type UsageOperation = 'chat_send' | 'task_create' | 'document_create'
export type UsagePlatform = 'android' | 'ios' | 'windows' | 'macos' | 'linux' | 'web'
type Activity = UsageArea | UsageOperation | 'app'
type Stage = 'none' | 'opened' | 'started' | 'acted' | 'progressed' | 'completed'
type Measure = 'app_open' | 'return_same_day' | 'return_next_day' | 'return_within_week' | 'return_later'
  | 'area_open' | 'activity_open' | 'activity_start' | 'first_action' | 'progress' | 'activity_complete'
  | 'activity_leave' | 'active_seconds' | 'control_use' | 'load_error'
export type UsageRow = { activity: Activity; measure: Measure; stage: Stage; control: 'none' | 'submit'; value: number }
export type UsageBatch = { schema: 1; platform: UsagePlatform; rows: UsageRow[] }
export type UsageState = { available: boolean; enabled: boolean; saveError: boolean; saving: boolean | null }
export const USAGE_ENDPOINTS = [
  'https://unlikeotherai.com/_metrics/v1/collect/nessie',
  'https://unlikeotherai.com/_metrics-qa/v1/collect/nessie',
] as const
const operations = new Set<string>(['chat_send', 'task_create', 'document_create'])
const activities = new Set<string>(['app', ...USAGE_AREAS, ...operations])
type UsageOptions = {
  endpoint: string
  platform: UsagePlatform
  now: () => number
  today: () => string
  storage: UsagePreference
  send: (endpoint: string, batch: UsageBatch, signal: AbortSignal) => Promise<void>
}

/** A choice belongs to this installation. Each signed-in team gets a separate counter. */
export class UsagePreference {
  private writing: Promise<void> | undefined
  private failed = false

  constructor(
    readonly read: () => string | null,
    private readonly write: (value: string) => void | Promise<void>,
  ) {}

  get pending() { return this.writing }
  get saveError() { return this.failed }

  /** A rejected Off must not turn back into a previously saved On when a team changes. */
  save(value: string): void | Promise<void> {
    let pending: Promise<void> | undefined
    const finish = (failed: boolean) => {
      this.failed = failed
      if (this.writing === pending) this.writing = undefined
    }
    try {
      // Browser storage is synchronous. Phone writes must reach storage in tap order.
      const write = this.writing ? this.writing.then(() => this.write(value)) : this.write(value)
      if (!write) return finish(false)
      pending = write.then(() => finish(false), () => finish(true))
      this.writing = pending
      return pending
    } catch {
      finish(true)
    }
  }
}

export class ProductUsage {
  private state: UsageState
  private listeners = new Set<() => void>()
  private rows = new Map<string, { row: UsageRow; at: number }>()
  private area: UsageArea | null = null
  private acted = false
  private lastInput = -Infinity
  private lastTick = 0
  private remainder = 0
  private paused = false
  private epoch = 0
  private sending: AbortController | null = null
  private day = ''

  constructor(private readonly options: UsageOptions) {
    this.state = {
      available: USAGE_ENDPOINTS.some(value => value === options.endpoint),
      enabled: false, saveError: false, saving: null,
    }
    this.lastTick = options.now()
  }

  getSnapshot = (): UsageState => this.state
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private publish(enabled: boolean, saveError: boolean, saving: boolean | null = null) {
    this.state = { ...this.state, enabled, saveError, saving }
    for (const listener of this.listeners) listener()
  }
  private reset() {
    this.epoch += 1
    this.rows.clear()
    this.sending?.abort()
    this.sending = null
    this.lastTick = this.options.now()
    this.lastInput = -Infinity
    this.remainder = 0
    this.acted = false
  }
  private saved(freshInstall = false): { enabled: boolean; day: string } | null {
    try {
      const raw = this.options.storage.read()
      if (raw === null) return { enabled: freshInstall, day: '' }
      if (!raw || raw.length > 512) return { enabled: false, day: '' }
      const value: unknown = JSON.parse(raw)
      if (typeof value !== 'object' || value === null || !('version' in value) || value.version !== 1) {
        return { enabled: false, day: '' }
      }
      return {
        enabled: 'enabled' in value && value.enabled === true,
        day: 'day' in value && typeof value.day === 'string' ? value.day : '',
      }
    } catch { return null }
  }
  restore() {
    if (!this.state.available) return
    const { storage } = this.options
    if (storage.pending) {
      const epoch = this.epoch
      void storage.pending.then(() => { if (epoch === this.epoch) this.restore() })
      return
    }
    const saved = this.saved(true)
    if (storage.saveError || !saved) return this.publish(false, true)
    if (saved.enabled) this.setConsent(true, saved.day)
    else this.publish(false, false)
  }
  /** Storage-event revocation is effective before another batch can leave this tab. */
  storageChanged() {
    const saved = this.saved()
    if (!saved?.enabled) {
      this.reset()
      this.day = ''
      this.publish(false, !saved)
    }
  }
  setConsent(enabled: boolean, previous = this.day) {
    if (!this.state.available) return
    this.reset()
    const epoch = this.epoch
    this.day = ''
    const today = this.options.today()
    const { storage } = this.options
    const pending = storage.save(JSON.stringify({ version: 1, enabled, day: enabled ? today : '' }))
    const finish = () => {
      if (epoch !== this.epoch) return
      const active = enabled && !storage.saveError
      this.day = active ? today : ''
      this.publish(active, storage.saveError)
      if (active) this.openApp(today, previous)
    }
    if (!pending) return finish()
    this.publish(false, false, enabled)
    void pending.then(finish)
  }
  private openApp(today: string, previous: string) {
    this.count('app', 'app_open')
    const stamp = Date.parse(previous)
    const days = (Date.parse(today) - stamp) / 86_400_000
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(previous) && Number.isFinite(stamp)
      && new Date(stamp).toISOString().slice(0, 10) === previous
    if (valid && Number.isInteger(days) && days >= 0) {
      this.count('app', days === 0 ? 'return_same_day' : days === 1 ? 'return_next_day'
        : days <= 7 ? 'return_within_week' : 'return_later')
    }
    if (this.area) this.openArea(this.area, true)
  }
  private count(activity: Activity, measure: Measure, stage: Stage = 'none', amount = 1, control: 'none' | 'submit' = 'none') {
    if (!this.state.enabled || !activities.has(activity)) return
    const now = this.options.now()
    for (const [key, entry] of this.rows) if (now - entry.at > 600_000) this.rows.delete(key)
    const key = [activity, measure, stage, control].join('|')
    const prior = this.rows.get(key)
    const cap = measure === 'active_seconds' ? 3600 : 1000
    if (prior) prior.row.value = Math.min(cap, prior.row.value + amount)
    else if (this.rows.size < 100) this.rows.set(key, { at: now, row: {
      activity, measure, stage, control, value: Math.min(cap, amount),
    } })
  }
  openArea(area: UsageArea | null, force = false) {
    if (area !== null && !USAGE_AREAS.some(value => value === area)) return
    if (this.area === area && !force) return
    this.tick()
    if (this.area && !force) this.count(this.area, 'activity_leave', this.acted ? 'acted' : 'started')
    this.area = area
    this.acted = false
    this.lastInput = -Infinity
    this.remainder = 0
    if (area) {
      this.count(area, 'area_open')
      this.count(area, 'activity_open', 'opened')
      this.count(area, 'activity_start', 'started')
    }
  }
  input() {
    this.tick()
    if (!this.state.enabled || !this.area || this.paused) return
    this.lastInput = this.options.now()
    if (!this.acted) {
      this.acted = true
      this.count(this.area, 'first_action', 'acted')
    }
  }
  pause(paused: boolean) {
    this.tick()
    this.paused = paused
    this.lastInput = -Infinity
  }
  tick() {
    const now = this.options.now()
    const elapsed = Math.max(0, Math.min(now, this.lastInput + 15_000) - this.lastTick)
    this.lastTick = now
    if (!this.state.enabled || !this.area || this.paused) return
    this.remainder += elapsed
    const seconds = Math.floor(this.remainder / 1000)
    if (seconds) this.count(this.area, 'active_seconds', this.acted ? 'acted' : 'started', seconds)
    this.remainder -= seconds * 1000
  }
  begin(operation: UsageOperation): (success: boolean) => void {
    if (!this.state.enabled || !operations.has(operation)) return () => undefined
    const epoch = this.epoch
    let finished = false
    this.count(operation, 'activity_open', 'opened')
    this.count(operation, 'activity_start', 'started')
    this.count(operation, 'first_action', 'acted')
    this.count(operation, 'control_use', 'acted', 1, 'submit')
    return success => {
      if (finished || epoch !== this.epoch || !this.state.enabled) return
      finished = true
      if (success) {
        this.count(operation, 'progress', 'progressed')
        this.count(operation, 'activity_complete', 'completed')
      } else this.count(operation, 'load_error', 'acted')
    }
  }
  async flush() {
    this.tick()
    if (!this.state.enabled || this.sending || !this.rows.size) return
    const now = this.options.now()
    const rows = [...this.rows.values()].filter(value => now - value.at <= 600_000).map(value => ({ ...value.row }))
    this.rows.clear()
    if (!rows.length) return
    const controller = new AbortController()
    this.sending = controller
    const timeout = setTimeout(() => controller.abort(), 8000)
    try {
      await this.options.send(
        this.options.endpoint, { schema: 1, platform: this.options.platform, rows }, controller.signal,
      )
    }
    catch { /* Best effort, no raw-event log or ambiguous-response retry. */ }
    finally {
      clearTimeout(timeout)
      if (this.sending === controller) this.sending = null
    }
  }
  dispose() {
    this.reset()
    this.publish(false, false)
  }
}

// Installed explicitly by the browser lifecycle owner; no import-time network or storage.
let current: ProductUsage | null = null
export const attachProductUsage = (value: ProductUsage | null) => { current = value }
/** The counter of the shell these screens run in: the phone apps make theirs without a page. */
export const attachedProductUsage = (): ProductUsage | null => current
export type ProductOperationObserver = (operation: UsageOperation, succeeded: boolean) => void
let operationObserver: ProductOperationObserver | null = null
export const attachProductOperationObserver = (observer: ProductOperationObserver | null) => {
  operationObserver = observer
}
export const observeProductOperation = async <T>(operation: UsageOperation, run: () => Promise<T>): Promise<T> => {
  const finish = current?.begin(operation)
  try {
    const result = await run()
    finish?.(true)
    operationObserver?.(operation, true)
    return result
  } catch (error) {
    finish?.(false)
    operationObserver?.(operation, false)
    throw error
  }
}
