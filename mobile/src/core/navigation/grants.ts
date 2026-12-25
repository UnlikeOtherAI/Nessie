import { adminDocumentUrl } from '../../lib/variant-identity'
import type { MeResponse, SignedInSession } from '../contract'
import { heldTeams, type HeldTeam } from '../session/teams'
import { messageIn } from './address'

/** The native module a screen's bearer is handed to (`NessieChat`, `NessieAndroidChat`). */
export type GrantModule = {
  admit(grant: Record<string, string>, origin: string): void
  retire(owner: string): void
  retireScope(generation: string): void
  /** The only teams whose reads may stay on the device. Everything read in another goes, in memory and on disk. */
  keepReads(origin: string, userId: string, teams: HeldTeam[]): void
  /**
   * True when a session of this page follows its screen to another query. A sheet over the page holds the session
   * it opened with: a board names its open ticket in its address, and the ticket goes on saving.
   */
  followsQuery(page: string): boolean
}

/** A closed screen keeps its session while it slides away. */
const RELEASE_AFTER_MS = 500
export const releaseLater = (run: () => void): (() => void) => {
  const timer = setTimeout(run, RELEASE_AFTER_MS)
  return () => clearTimeout(timer)
}

/** One screen that may read: its visit, the address its session is for, and an optional one-time intent address. */
export type Admittance = { key: string; path: string; intent?: string }

type Config = {
  module: GrantModule
  adminUrl: string
  apiOrigin: string
  /** `[{ id, label, image }]`, the teams a message can be shared to. */
  teams(session: SignedInSession): string
  /** What a message of this device names as its browser, or null without one. */
  browser(): string | null
  report(error: unknown): void
}

type Admitted = Admittance & { owner: string; token: string; teams: string; browser: string | null }

/** Names one screen's session to native code. It is an address on the bridge, never a credential. */
const ownerId = (): string => {
  const hex = () => Math.floor(Math.random() * 0x1_0000_0000).toString(16).padStart(8, '0')
  const [a, b, c, d] = [hex(), hex(), hex(), hex()]
  return `${a}-${b.slice(0, 4)}-4${b.slice(5)}-8${c.slice(1, 4)}-${c.slice(4)}${d}`
}

const pageOf = (path: string): string => path.replace(/\?.*$/s, '')

/**
 * Gives every open screen a session of its own and takes it back when the
 * screen closes. The bearer goes from here to native code and nowhere else: a
 * publisher, a view and the saved history only ever see the owner's id.
 */
export class ScreenGrants {
  private readonly open = new Map<string, Admitted>()
  /** Owners whose screen has a newer session under the same visit, by owner. */
  private readonly replaced = new Map<string, string>()
  private generation = ''
  /** What `keepReads` was last told. Empty until it was asked once, so a cold start always asks. */
  private kept = ''

  constructor(private readonly config: Config) {}

  /**
   * Gives each of these screens a session. One that stays keeps its owner and
   * takes a renewed bearer under the same one, so nothing is read again. The
   * screens that closed keep theirs until `release`, so a page that is sliding
   * away does not go blank on the way.
   */
  admit(session: SignedInSession, wanted: readonly Admittance[]): void {
    if (this.generation && this.generation !== session.generation) this.retireScope(this.generation)
    this.generation = session.generation
    // Before a screen may read: a cold start can open another person or team than the last one.
    this.keepReads(session.me)
    const teams = this.config.teams(session)
    const browser = this.config.browser()
    for (const { key, path, intent } of wanted) {
      const current = this.open.get(key)
      if (current && current.path === path && current.intent === intent && current.token === session.token
        && current.teams === teams && current.browser === browser) continue
      // The same screen at another address of its own takes a new session, and the old one goes after it.
      const owner = current && this.follows(current.path, path) ? current.owner : ownerId()
      if (!this.hand(session, owner, path, teams, browser, intent)) continue
      if (current && current.owner !== owner) this.replaced.set(current.owner, key)
      this.open.set(key, { key, path, ...(intent ? { intent } : {}), owner, token: session.token, teams, browser })
    }
  }

  /** Takes the session of every screen that is not one of these. */
  release(wanted: readonly Admittance[]): void {
    const keep = new Set(wanted.map(({ key }) => key))
    for (const owner of this.replaced.keys()) this.config.module.retire(owner)
    this.replaced.clear()
    for (const [key, { owner }] of this.open) {
      if (keep.has(key)) continue
      this.open.delete(key)
      this.config.module.retire(owner)
    }
  }

  owner(key: string): string | null { return this.open.get(key)?.owner ?? null }

  /**
   * The visit an event from a screen belongs to, or null for one that has closed. A screen that changed its own
   * address and asks for something in the same moment still speaks as the session it had: a ticket that closes
   * and opens its Dev page does both at once.
   */
  visit(owner: string): string | null {
    for (const [key, entry] of this.open) if (entry.owner === owner) return key
    return this.replaced.get(owner) ?? null
  }

  /** The person signed out, or changed team: drafts and everything read end with the generation. */
  end(): void {
    if (this.generation) this.retireScope(this.generation)
    this.generation = ''
    this.config.module.retire('')
    this.keepReads(null)
  }

  private keepReads(me: MeResponse | null): void {
    const userId = me?.user.id ?? ''
    const teams = me ? heldTeams(me) : []
    const next = JSON.stringify([userId, teams])
    if (next === this.kept) return
    this.kept = next
    this.config.module.keepReads(this.config.apiOrigin, userId, teams)
  }

  private follows(from: string, to: string): boolean {
    if (from === to) return true
    const page = pageOf(to)
    // An Admin or Settings page reads its query once, when it opens.
    return page === pageOf(from) && !/^\/(?:admin|settings)\//.test(page) && this.config.module.followsQuery(page)
  }

  private retireScope(generation: string): void {
    this.open.clear()
    this.replaced.clear()
    this.config.module.retireScope(generation)
  }

  private hand(
    session: SignedInSession, owner: string, path: string, teams: string, browser: string | null, intent?: string,
  ): boolean {
    const { adminUrl, apiOrigin, module, report } = this.config
    const { me, token, generation } = session
    const named = {
      owner, path, generation, token,
      userId: me.user.id, teamId: me.context.teamId, organizationId: me.context.organizationId,
    }
    if (Object.values(named).some(value => !value)) {
      report(new Error('A screen could not be given a session: its grant is incomplete.'))
      return false
    }
    const grant: Record<string, string> = {
      ...named, teams,
      adminOrigin: new URL(adminUrl).origin,
      messageLinkEntry: adminDocumentUrl(adminUrl, '/login').href,
      teamGoogleReviewURL: adminDocumentUrl(adminUrl, '/settings/google?reviewChannel=team').href,
    }
    if (intent) grant.intent = intent
    const highlight = messageIn(path)
    if (highlight) grant.highlightMessageId = highlight
    if (browser) grant.nativeBrowserClientId = browser
    module.admit(grant, apiOrigin)
    return true
  }
}
