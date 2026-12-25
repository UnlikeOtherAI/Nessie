import type { AdminHostHandle } from '../../admin-host'
import type { SignedInSession, SignedInAccount } from '../contract'
import type { AccessGate } from '../services'
import type { Setting } from '../services/settings'
import { besideIn } from './address'
import type { NavigationController } from './controller'
import type { ScreenGrants } from './grants'
import { HOLD_SCREEN } from './hold'
import type { NavEntry } from './presenter'
import { topOf } from './reducer'
import { confirmedAddress, creationAddress, messageAddress } from './requests'
import { activeVisit, HOME_SCREEN, LIST_SCREEN, visitsOf } from './scene'

/** One request from a native screen. `owner` names the screen's session. */
export type ScreenRequest = { owner: string; id: string; value: string }

export type ActionHost = {
  navigation: Pick<NavigationController,
    'back' | 'closeSheet' | 'getView' | 'markMissing' | 'open' | 'select'>
  grants: Pick<ScreenGrants, 'visit'>
  session(): SignedInSession | null
  /** Every account signed in on this device. */
  accounts(): Promise<SignedInAccount[]>
  sendAccounts(owner: string, json: string): void
  switchAccount(account: SignedInAccount): Promise<void>
  switchTeam(teamId: string): Promise<void>
  signOut(): Promise<void>
  /** Asks for a newer bearer, and for `me` as it is now. */
  renew(): Promise<void>
  admin(): AdminHostHandle | null
  /** A web address in what a person reads: a page of the app, or the browser. */
  follow(url: string): void
  /** Opens an external URL in the system browser. */
  openExternal?(url: string): void
  /** Opens on-device dictation setup / screen. */
  openDictation?(): void
  /** The person is writing on this screen, so a push waits. */
  editing(owner: string, busy: boolean): void
  openTeamPicker(): void
  /** Shows the browser on this device, and says so when it cannot. */
  openBrowser(): Promise<void>
  /** A screen's conversation, for an assistant that asks to open the browser beside it. */
  showBrowser(screen: string, thread: string): void
  /** A conversation on this device posted a message, so an agent's answer may take the person to a page. */
  sent(value: string): void
  /** The person chose another picture of themselves or their team on a native screen. */
  pictureReplaced(whose?: 'person' | 'team'): void
  /** Whether the organisation may use Nessie, and the reminder about it. */
  access(): Pick<AccessGate, 'again' | 'dismiss'> | null
  /** Focus mode, the language or the text size, for this person everywhere. */
  change(setting: Setting, value: string): void
  report(error: unknown): void
}

/**
 * Answers what the native screens ask for
 * (docs/plans/2026-12-24-native-without-webview/native-actions.md). A request
 * counts only while its screen is the one a person can touch, except for a
 * newer session, which a covered screen needs too.
 */
export class ScreenActions {
  constructor(private readonly host: ActionHost) {}

  handle({ owner, id, value }: ScreenRequest): void {
    const { host } = this
    // A screen says it left its conversation as it closes, after it stopped being the one in front.
    if (id === 'browser-thread') return host.showBrowser(owner, value)
    const key = host.grants.visit(owner)
    if (key === null) return
    if (id === 'renew') return this.run(host.renew())
    if (id === 'defer-push') return host.editing(owner, value === 'true')
    if (!this.touchable(key)) return
    switch (id) {
      case 'navigate': return host.navigation.open(value)
      case 'follow': return host.follow(value)
      case 'open-external': return (host.openExternal ?? host.follow)(value)
      case 'open-dictation': return host.openDictation?.()
      case 'back': return this.back(key)
      case 'close': return this.close(key)
      case 'confirm': return this.confirm(key)
      case 'admin': return host.admin()?.perform(value)
      case 'refresh': return this.run(host.admin()?.refresh() ?? Promise.resolve())
      case 'open-or-missing': return this.openOrMissing(key, value)
      // The screen knows no page for its own address: it says so, as for any other.
      case 'missing': return host.navigation.markMissing(key)
      case 'present-message': return this.openIf(messageAddress(value))
      case 'create': return this.create(value)
      case 'account': return host.navigation.open('/account-menu')
      case 'team-picker': return host.openTeamPicker()
      case 'open-browser': return this.run(host.openBrowser())
      case 'message-sent': return host.sent(value)
      case 'picture-replaced': return host.pictureReplaced('person')
      case 'team-picture-replaced': return host.pictureReplaced('team')
      case 'check-access': return host.access()?.again()
      case 'dismiss-billing': return host.access()?.dismiss()
      case 'focus': case 'language': case 'text-size': return host.change(id, value)
      case 'accounts': return this.run(this.listAccounts(owner))
      case 'switch-account': return this.run(this.switchAccount(value))
      case 'switch-team': return this.run(host.switchTeam(value))
      case 'logout': return this.run(host.signOut())
      // The frame's: the screen has drawn, so what the last run left on it goes.
      case 'ready': return
      default: host.report(new Error(`A native screen asked for ${id}, which nothing answers.`))
    }
  }

  create(value: string): void { this.openIf(creationAddress(value)) }

  /** The system's Back, or a screen's own. True when something closed. */
  leave(): boolean {
    const { state } = this.host.navigation.getView()
    // A step inside an Admin screen closes before the screen does. UIKit has already popped by now.
    if (!state.sheet && state.layout.platform === 'android' && this.host.admin()?.back() === true) return true
    return this.host.navigation.back()
  }

  private openIf(address: string | null): void {
    if (address !== null) this.host.navigation.open(address)
  }

  private touchable(key: string): boolean {
    const { state } = this.host.navigation.getView()
    // It stands in front of everything, a sheet too.
    if (key === HOLD_SCREEN) return true
    if (state.sheet) return state.sheet.key === key
    if (key === HOME_SCREEN || key === LIST_SCREEN || topOf(state)?.key === key) return true
    return besideIn(state.layout, state.selected) && visitsOf(state, [state.selected]).some(entry => entry.key === key)
  }

  private visit(key: string): NavEntry | null {
    const { state } = this.host.navigation.getView()
    const active = activeVisit(state)
    return active?.key === key ? active : visitsOf(state, [state.selected]).find(entry => entry.key === key) ?? null
  }

  private back(key: string): void {
    if (this.sheet(key)) this.host.navigation.closeSheet(key)
    else this.leave()
  }

  private close(key: string): void {
    if (this.sheet(key)) this.host.navigation.closeSheet(key)
    else this.host.navigation.back()
  }

  private sheet(key: string): boolean { return this.host.navigation.getView().state.sheet?.key === key }

  private confirm(key: string): void {
    const { navigation } = this.host
    const entry = this.visit(key)
    const beneath = topOf(navigation.getView().state)
    this.close(key)
    const next = entry ? confirmedAddress(entry.address, beneath?.address ?? null) : null
    if (next !== null) navigation.open(next, 'replace')
  }

  /**
   * A screen could not draw what it was asked to. An address of its own opens
   * like any other; without one, the screen itself says so in its place.
   */
  private openOrMissing(key: string, value: string): void {
    const { navigation, report } = this.host
    const entry = this.visit(key)
    if (value && value !== entry?.address) return navigation.open(value)
    // The section and not the address: an address names people and records.
    report(new Error(`A native screen of ${entry?.address.split(/[/?]/, 2)[1] ?? key} could not draw its address.`))
    if (entry) navigation.markMissing(key)
  }

  private async others(): Promise<SignedInAccount[]> {
    const own = this.host.session()?.me.user.id
    return (await this.host.accounts()).filter(({ user }) => user.id !== own)
  }

  private async listAccounts(owner: string): Promise<void> {
    let accounts: SignedInAccount[] = []
    try {
      accounts = await this.others()
    } catch (error) {
      // The sheet still offers to sign out and to add an account.
      this.host.report(error)
    }
    this.host.sendAccounts(owner, JSON.stringify(accounts.map(({ user }) => ({
      user: { id: user.id, displayName: user.displayName ?? user.email, email: user.email, avatarUrl: user.avatarUrl },
    }))))
  }

  private async switchAccount(userId: string): Promise<void> {
    const account = (await this.others()).find(({ user }) => user.id === userId)
    if (account) await this.host.switchAccount(account)
  }

  private run(work: Promise<void>): void { void work.catch(error => this.host.report(error)) }
}
