import type { CoreService, CoreServiceContext } from '../contract'
import type { AppCore } from '../navigation/app-core'
import { pathnameOf } from '../navigation/address'
import { countOf, fieldsOf, readData, rowsOf, textOf } from '../navigation/read'
import { topOf } from '../navigation/reducer'
import type { KeyValueStore } from '../navigation/storage'
import { startPulse, type Front, type Report } from './pulse'

export type Announcement = {
  text: string
  /** An address in the app, or one outside it. Null: it leads nowhere. */
  link: string | null
  /** Changes whenever its text or its link does, and brings it back. */
  revision: string
}

export type AnnouncementCore = Pick<AppCore, 'adminShell' | 'chrome' | 'navigation'>

const BANNER = '/api/v1/billing-platform/announcements/banner'
const NEWS = '/api/v1/billing-platform/news'
/** This device's own choice, as in a browser. It says nothing about who made it. */
const CLOSED_KEY = 'nessie.announcement.dismissedRevision'
export const ANNOUNCEMENT_MS = 60_000
const NEWS_MS = 30_000

type Parts = { front: Front; storage: Pick<KeyValueStore, 'getItem' | 'setItem'>; report: Report }

const announcementIn = (answer: unknown): Announcement | null => {
  const { text, linkUrl, revision } = fieldsOf(answer)
  return textOf(text) && textOf(revision)
    ? { text: textOf(text), link: textOf(linkUrl) || null, revision: textOf(revision) } : null
}

/** What the people behind Nessie have to say: one announcement over the app, and what is new or unread in the news. */
export class Announcements {
  private core: AnnouncementCore | null = null
  private current: Announcement | null = null
  /** Undefined until it is read, and nothing is shown before that: it may have been closed already. */
  private closed: string | null | undefined
  private shown: Announcement | null = null
  /** The newest publication already known to this person. The first answer only sets it. */
  private published: { person: string; publication: string } | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly parts: Parts) {}

  attach(core: AnnouncementCore): void { this.core = core }

  getState = (): Announcement | null => this.shown

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** The person has read it. It stays away on this device until it says something else. */
  close = (): void => {
    if (!this.current) return
    this.closed = this.current.revision
    this.show()
    this.parts.storage.setItem(CLOSED_KEY, this.closed).catch(this.parts.report)
  }

  readonly service: CoreService = { name: 'announcements', start: context => {
    if (!this.core) throw new Error('Announcements start before the core that shows them.')
    return this.follow(this.core, context)
  } }

  private follow(core: AnnouncementCore, context: CoreServiceContext): () => void {
    const { front, report } = this.parts
    const banner = startPulse({
      context, front, report, every: ANNOUNCEMENT_MS,
      run: async wanted => {
        const [current] = await Promise.all([readData(context.request, BANNER).then(announcementIn), this.recall()])
        if (!wanted()) return
        this.current = current
        this.show()
      },
    })
    const reading = (): boolean =>
      pathnameOf(topOf(core.navigation.getView().state)?.address ?? '/') === '/news'
    const news = startPulse({
      context, front, report, every: NEWS_MS,
      run: async wanted => {
        const answer = fieldsOf(await readData(context.request, NEWS))
        if (!wanted()) return
        core.chrome.tell({ unreadNews: countOf(answer.unreadCount) })
        this.tellOfPublication(core, context.session().me.user.id, answer, reading())
      },
    })
    let was = reading()
    const stop = core.navigation.subscribe(() => {
      const now = reading()
      // The news marks itself read while it is open.
      if (was && !now) news.again()
      was = now
    })
    return () => {
      stop()
      banner.stop()
      news.stop()
      this.current = null
      this.show()
    }
  }

  /** A new publication is said once, as on the web: unless it is muted, read already or being read. */
  private tellOfPublication(
    core: AnnouncementCore, person: string, news: Record<string, unknown>, reading: boolean,
  ): void {
    const newest = rowsOf(news.articles)[0]
    const publication = newest ? `${textOf(newest.id)}:${String(newest.publicationVersion)}` : ''
    const before = this.published
    this.published = { person, publication }
    if (before?.person !== person || before.publication === publication) return
    if (reading || news.notificationsMuted === true || countOf(news.unreadCount) === 0) return
    const copy = core.navigation.copy().news
    core.adminShell.notice({
      title: copy.title,
      body: textOf(newest?.title) || copy.fallback,
      actionLabel: copy.open,
      open: () => core.navigation.open('/news?tab=news'),
    })
  }

  private async recall(): Promise<void> {
    if (this.closed !== undefined) return
    const saved = await this.parts.storage.getItem(CLOSED_KEY).catch((error: unknown) => {
      this.parts.report(error)
      return null
    })
    // The person may have closed one while the storage was read.
    this.closed ??= saved
  }

  private show(): void {
    const next = this.current?.revision === this.closed ? null : this.current
    if (next?.revision === this.shown?.revision) return
    this.shown = next
    for (const listener of [...this.listeners]) listener()
  }
}
