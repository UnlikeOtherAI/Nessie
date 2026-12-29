import {
  attachProductUsage, ProductUsage, UsagePreference, USAGE_AREAS, USAGE_ENDPOINTS, type UsageArea, type UsageBatch,
} from '../../../../admin/src/lib/product-usage'
import type { CoreService, CoreServiceContext } from '../contract'
import { pathnameOf } from '../navigation/address'
import type { AppCore } from '../navigation/app-core'
import { topOf } from '../navigation/reducer'
import type { KeyValueStore } from '../navigation/storage'
import { matchSurface } from '../navigation/surfaces'
import { startPulse, type Front, type Report } from './pulse'

type Parts = {
  /** One of the collector's two addresses. Anything else, also none, counts nothing. */
  endpoint: string
  platform: 'ios' | 'android'
  front: Front
  storage: Pick<KeyValueStore, 'getItem' | 'setItem'>
  /** Written since the first version of the app: where it is, an earlier version ran here. */
  olderKey: string
  /** Sends the counts without a credential. */
  send(endpoint: string, batch: UsageBatch, signal: AbortSignal): Promise<void>
  report: Report
}

export const FLUSH_MS = 15_000

const keyFor = (endpoint: string): string =>
  endpoint === USAGE_ENDPOINTS[1] ? 'nessie.product-counts.qa.v1' : 'nessie.product-counts.v1'

/** Finance, tables and a family's own sections are no areas of the contract with the collector. */
const areaOf = (address: string): UsageArea | null => {
  const section = matchSurface(pathnameOf(address))?.surface.section
  return USAGE_AREAS.find(area => area === section) ?? null
}

const dateOf = (time: number): string => {
  const date = new Date(time)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}

/**
 * The optional product counts (docs/testing/product-usage.md): the web's own
 * counter, fed with the sections a person opens in the native app. It is on in
 * a fresh installation. One that was updated from a version with a web page
 * starts off, because a choice made in that page cannot be read here, and a
 * saved Off has to be respected.
 */
export class UsageCounter {
  private core: Pick<AppCore, 'navigation' | 'chrome'> | null = null
  private saved: string | undefined
  private readonly choice: UsagePreference
  private loading: Promise<void> | undefined

  constructor(private readonly parts: Parts) {
    this.choice = new UsagePreference(() => {
      if (this.saved === undefined) throw new Error('The sharing choice was not read.')
      return this.saved
    }, async value => {
      await parts.storage.setItem(keyFor(parts.endpoint), value)
      this.saved = value
    })
  }

  /** Called before anybody can sign in, while the storage still says whether an earlier version ran here. */
  attach(core: Pick<AppCore, 'navigation' | 'chrome'>): void {
    this.core = core
    if (USAGE_ENDPOINTS.some(endpoint => endpoint === this.parts.endpoint)) this.loading = this.load()
  }

  readonly service: CoreService = { name: 'product usage', start: context => {
    if (!this.core) throw new Error('Usage is counted before the core that opens the screens.')
    return this.loading ? this.count(this.core, context, this.loading) : () => {}
  } }

  private async load(): Promise<void> {
    const { endpoint, olderKey, report, storage } = this.parts
    try {
      const [saved, older] = await Promise.all([storage.getItem(keyFor(endpoint)), storage.getItem(olderKey)])
      if (saved === null) await this.choice.save(JSON.stringify({ version: 1, enabled: older === null, day: '' }))
      else this.saved = saved
    } catch (error) {
      report(error)
    }
  }

  private count(
    core: Pick<AppCore, 'navigation' | 'chrome'>, context: CoreServiceContext, loading: Promise<void>,
  ): () => void {
    const { clock, inFront } = this.parts.front
    const owner = new ProductUsage({
      endpoint: this.parts.endpoint, platform: this.parts.platform, send: this.parts.send,
      now: () => clock.now(), today: () => dateOf(clock.now()),
      storage: this.choice,
    })
    // Shared modules find the counter here, and Your settings holds its switch.
    attachProductUsage(owner)
    const unsubscribeChoice = owner.subscribe(() => {
      const { enabled, saveError, saving } = owner.getSnapshot()
      if (saving !== null) core.chrome.showProductCounts(saving ? 'saving-on' : 'saving-off')
      else core.chrome.showProductCounts(saveError ? 'failed' : enabled ? 'on' : 'off')
    })
    let ended = false
    void loading.then(() => { if (!ended) owner.restore() })

    let at: string | undefined
    const open = (): void => {
      const top = topOf(core.navigation.getView().state)
      if (!top || top.key === at) return
      const first = at === undefined
      at = top.key
      const area = areaOf(top.address)
      // A touch inside a Swift or a Compose screen never reaches here. Opening another screen is one.
      if (!first) owner.input()
      owner.openArea(area)
    }
    owner.pause(!inFront())
    open()
    const stops = [
      core.navigation.subscribe(open),
      // Before the pulse, whose last message has to hold the time until now.
      context.onForeground(foreground => owner.pause(!foreground)),
      startPulse({
        context, front: this.parts.front, report: this.parts.report, every: FLUSH_MS,
        run: () => owner.flush(), leave: () => owner.flush(),
      }).stop,
    ]
    return () => {
      ended = true
      for (const stop of stops) stop()
      unsubscribeChoice()
      core.chrome.showProductCounts('')
      attachProductUsage(null)
      owner.dispose()
    }
  }
}
