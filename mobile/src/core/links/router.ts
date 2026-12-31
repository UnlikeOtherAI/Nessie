import { PushInbox } from '../../lib/push-inbox'
import type { TeamChoice } from '../contract'
import { fieldsOf, readData, textOf } from '../navigation/read'
import { approvalTeam, classifyLink, type LinkConfig, type TeamIds } from './classify'

export type LinkHost = {
  signedIn(): boolean
  /** Opens an address with its parents beneath it. Held until somebody is signed in. */
  open(address: string): void
  request: Parameters<typeof readData>[0]
  /** The team that is open now, as the server names it. */
  team(): TeamIds | null
  /** One of the person's teams by its id, or null when they are not in it. */
  ownTeam(teamId: string): TeamChoice | null
  /**
   * Resolves true once the team is the open one. It tells the person when it is not. `address` is where
   * the link leads: a proof in the system browser finishes there when the system closes the app meanwhile.
   */
  switchTeam(choice: TeamChoice, address: string): Promise<boolean>
  /** This link names a team the person is not in. */
  refused(): void
  /** The team of a link could not be checked: no connection, or the server refused. */
  failed(error: unknown): void
  signInReturned(callbackUrl: string): void
  /** False when no screen of this session waits for this consent, null while none can be asked yet. */
  consentReturned(callbackUrl: string): boolean | null
  /** A consent a native page started itself: it hears the answer from its own browser session. */
  ownConsent(url: string): boolean
  openOutside(url: string): void
  report(error: unknown): void
}

type TeamLink = { host: string; team: string; address: string }

/**
 * Everything that opens the app at an address from outside: a tapped
 * notification, a universal link, a return of the system browser.
 */
export class LinkRouter {
  private readonly inbox = new PushInbox()
  /** A link that names its team and arrived before anybody was signed in. */
  private waiting: (() => void) | null = null
  /** A consent that came back before the Admin screens were there again. */
  private consent: string | null = null
  /** A later link wins over an earlier one that still waits, or whose team is still being looked up. */
  private latest = 0

  constructor(private readonly config: LinkConfig, private readonly host: LinkHost) {}

  /** A tapped notification. It waits while the person writes on the open screen. */
  receivePush(address: string): void { this.deliver(this.inbox.receive(address)) }

  /** The person started or finished writing. */
  hold(busy: boolean): void { this.deliver(this.inbox.hold(busy)) }

  receiveUrl(url: string): void {
    const { host } = this
    if (host.ownConsent(url)) return
    const link = classifyLink(url, this.config)
    switch (link.kind) {
      case 'open': return this.arrive(link.address)
      case 'sign-in': return host.signInReturned(link.callbackUrl)
      case 'outside': return host.openOutside(link.url)
      case 'consent': return this.returnConsent(link.callbackUrl)
      case 'team': return this.whenSignedIn(() => this.openTeam(link))
      case 'own-team': return this.whenSignedIn(() => this.openOwnTeam(link.teamId, link.address))
      case 'refused': host.report(new Error('The system opened the app with an address that is no link.'))
    }
  }

  /**
   * A web address in something a person reads. It opens a page of the app, in the team that has it, or the
   * browser. Whoever wrote it cannot finish a sign-in or a consent with it.
   */
  follow(url: string): void {
    const link = classifyLink(url, this.config)
    if (link.kind === 'open') this.arrive(link.address)
    else if (link.kind === 'team') this.whenSignedIn(() => this.openTeam(link))
    else if (/^https?:/i.test(url)) this.host.openOutside(url)
  }

  /** Somebody is signed in, so what waited for that can go on. */
  resume(): void {
    const { waiting } = this
    this.waiting = null
    waiting?.()
  }

  /** The Admin screens can be asked now, so a consent that waited for them goes on. */
  screenReady(): void {
    const { consent } = this
    this.consent = null
    if (consent !== null) this.returnConsent(consent)
  }

  /** The person signed out. What another person was opening is not opened for the next one. */
  forget(): void {
    this.latest += 1
    this.waiting = null
    this.consent = null
  }

  private returnConsent(callbackUrl: string): void {
    const taken = this.host.consentReturned(callbackUrl)
    if (taken === null) this.consent = callbackUrl
    else if (!taken) this.host.report(new Error('An account consent came back and no screen was waiting for it.'))
  }

  private deliver(address: string | null): void {
    if (address === null) return
    this.inbox.acknowledge(address)
    this.arrive(address)
  }

  private whenSignedIn(work: () => Promise<void>): void {
    const { host } = this
    if (host.signedIn()) void work().catch(error => host.failed(error))
    else this.waiting = () => this.whenSignedIn(work)
  }

  /** A program's sign-in request is answered in the team it was made for, and in no other. */
  private arrive(address: string): void {
    const team = approvalTeam(address)
    if (team === undefined) this.open(address)
    else if (team === null) this.host.refused()
    else this.whenSignedIn(() => this.openIn(team, address))
  }

  private open(address: string): void {
    this.latest += 1
    this.waiting = null
    this.host.open(address)
  }

  private async openTeam({ host: name, team: slug, address }: TeamLink): Promise<void> {
    const { host } = this
    const turn = this.latest += 1
    const query = new URLSearchParams({ host: name, team: slug })
    const team = fieldsOf(fieldsOf(await readData(host.request, `/api/hosts/team?${query}`)).team)
    if (turn !== this.latest) return
    const organizationId = textOf(team.externalOrgId)
    const teamId = textOf(team.externalTeamId)
    if (!organizationId || !teamId) return host.refused()
    // The address may be a sign-in request that names a team itself.
    if (await this.enter({ kind: 'uoa', organizationId, teamId }, turn, address)) this.arrive(address)
  }

  private async openOwnTeam(teamId: string, address: string): Promise<void> {
    const team = this.host.ownTeam(teamId)
    if (!team) return this.host.refused()
    if (await this.enter(team, this.latest += 1, address)) this.open(address)
  }

  private async openIn(team: TeamIds, address: string): Promise<void> {
    if (await this.enter({ kind: 'uoa', ...team }, this.latest += 1, address)) this.open(address)
  }

  /** True once this team is the open one and no newer link has taken over. */
  private async enter(team: TeamChoice, turn: number, address: string): Promise<boolean> {
    const { host } = this
    const open = host.team()
    const here = open?.organizationId === team.organizationId && open.teamId === team.teamId
    if (!here && !await host.switchTeam(team, address)) return false
    // The switch itself ends the earlier session, so only a newer link stops this one.
    return turn === this.latest
  }
}
