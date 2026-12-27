import type { MeResponse } from '@nessie/schemas/identity'
import { isAdminRole } from '@nessie/schemas/membership-roles'
import type { PageHelp } from '../../../../admin/src/facades/page-help/model'
import { pageHelpAt, topicHelp } from '../../../../admin/src/facades/page-help/pages'
import { isPageHelpTopic } from '../../../../admin/src/facades/page-help/content'
import type { PageHelpTopic } from '../../../../admin/src/lib/page-help-topics'
import { catalogText } from '../../../../admin/src/facades/page-help/words'
import type { NativeLocale } from '../../i18n/native'
import { releaseHelpCatalogCache } from './help-words'
import type { Report } from './pulse'

export type { PageHelp }

/** One namespace of the web's words, in one language (`help-words.ts`). */
export type HelpCatalog = (locale: NativeLocale) => (namespace: string) => unknown

/** Enough for every screen of every tab. Writing one again costs little. */
const MOST_KEPT = 40

/** What the web's help says about a screen of the app: chosen by its address, or by the topic it names. */
export class PageHelps {
  private readonly topics = new Map<string, PageHelpTopic>()
  private readonly written = new Map<string, PageHelp | null>()

  constructor(private readonly catalog: HelpCatalog, private readonly report: Report) {}

  /** A screen whose address does not say enough names its help itself. True when that changed. */
  name(owner: string, topic: unknown): boolean {
    const next = typeof topic === 'string' && isPageHelpTopic(topic) ? topic : undefined
    if (this.topics.get(owner) === next) return false
    if (next) this.topics.set(owner, next)
    else this.topics.delete(owner)
    return true
  }

  of(owner: string, address: string, locale: NativeLocale, me: MeResponse): PageHelp | null {
    const topic = this.topics.get(owner)
    const managesTeam = me.user.roleIds.some(isAdminRole) && Boolean(me.context.teamId)
    const key = [locale, managesTeam, topic ?? address].join(' ')
    const known = this.written.get(key)
    if (known !== undefined) return known
    let help: PageHelp | null = null
    try {
      const text = catalogText(this.catalog(locale))
      help = topic ? topicHelp(topic, text) : pageHelpAt(address, { managesTeam }, text)
    } catch (error) { this.report(error) }
    if (this.written.size >= MOST_KEPT) this.written.clear()
    this.written.set(key, help)
    return help
  }

  trim(): void {
    this.written.clear()
    releaseHelpCatalogCache()
  }

  forget(): void {
    this.topics.clear()
    this.written.clear()
    releaseHelpCatalogCache()
  }
}
