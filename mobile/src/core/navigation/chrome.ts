import { teamDirectoryImageUrl } from '../../../../admin/src/lib/team-avatar'
import {
  reduceNativeShellPresentation, type FamilyLook, type NativeShellPresentation,
} from '../../components/native-shell-presentation'
import type { NativeShellMessage } from '../../lib/native-shell-message'
import type { MeResponse } from '../contract'
import { activeTeam, type ReachableTeam, type TeamInterface } from '../session/teams'
import { sectionAllowed } from './sections'

type Account = NativeShellPresentation['nativeAccount']
type Pictured = Pick<ReachableTeam, 'active' | 'id' | 'image'>

/**
 * The colours, names and pictures around the screens. The core fills in what
 * `me` says. Badges and the team's own colours come from the services
 * (`core/services`) through `dispatch`, and the rest of what they know through a method each.
 */
export class ShellChrome {
  private readonly listeners = new Set<() => void>()
  /** The team's picture in its uploaded theme, which stands in for its own. */
  private logo: string | null = null
  private team: Pictured | null = null
  /** How often a team's picture was replaced here. It keeps its address, so the address says which one it is. */
  private readonly replaced = new Map<string, number>()

  /** `state` may hold the last session's colours. `blank` never does. */
  constructor(private state: NativeShellPresentation, private readonly blank: NativeShellPresentation) {}

  getState = (): NativeShellPresentation => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  dispatch = (message: NativeShellMessage): void => {
    this.move(reduceNativeShellPresentation(this.state, message))
  }

  /** Names the person and the team. What a service said about them stays while they are the same. */
  learn(me: MeResponse, scope: TeamInterface): void {
    const team = activeTeam(me, scope)
    const { nativeAccount, teamContextId } = this.state
    const samePerson = nativeAccount.userId === me.user.id
    const sameTeam = teamContextId === me.context.teamId
    if (!sameTeam) this.logo = null
    this.team = team
    let next: NativeShellPresentation = {
      ...this.state,
      nativeAccount: {
        // The screens find the picture themselves: an uploaded one is behind the bearer, which only they hold.
        ...nativeAccount, userId: me.user.id, name: me.user.displayName ?? me.user.email, avatarUrl: null,
        focusModeEnabled: me.user.preferences?.focusModeEnabled === true,
        ...(samePerson ? {} : { presence: 'offline' as const, statusEmoji: null }),
      },
      textSize: me.user.preferences?.fontScale ?? 'medium',
      unreadNews: samePerson ? this.state.unreadNews : 0,
      ...(samePerson && sameTeam ? {} : { billingReminder: '', billingHold: '', unreadAlerts: 0, family: null }),
      teamContextId: me.context.teamId, teamName: team?.label ?? null, teamAvatarUrl: this.openPicture(),
    }
    if (!samePerson || !sameTeam) {
      next = reduceNativeShellPresentation({ ...next, projectShortcuts: [] }, { type: 'nessie:attention', badges: {} })
    }
    const projects = sectionAllowed(me, 'projects')
    this.move(reduceNativeShellPresentation(next, {
      type: 'nessie:creation-options', project: projects && me.context.standing !== 'guest',
      website: me.context.standing !== 'guest',
      agent: sectionAllowed(me, 'admin'),
      ticket: projects && samePerson && sameTeam && this.state.creationOffers.ticket,
    }))
  }

  /** Whether this person has a project to put a ticket in. */
  offerTicket(ticket: boolean): void {
    const { creationOffers } = this.state
    if (ticket !== creationOffers.ticket) this.move({ ...this.state, creationOffers: { ...creationOffers, ticket } })
  }

  /** How others see this person now. Without a status, the last one stays. */
  appear(presence: Account['presence'], statusEmoji = this.state.nativeAccount.statusEmoji): void {
    const { nativeAccount } = this.state
    if (presence === nativeAccount.presence && statusEmoji === nativeAccount.statusEmoji) return
    this.move({ ...this.state, nativeAccount: { ...nativeAccount, presence, statusEmoji } })
  }

  /** How many alerts and news this person has not read, and what billing reminds them of or holds. */
  tell(news: Partial<Pick<NativeShellPresentation,
    'billingReminder' | 'billingHold' | 'unreadAlerts' | 'unreadNews'>>): void {
    const next = { ...this.state, ...news }
    const { billingReminder, billingHold, unreadAlerts, unreadNews } = this.state
    if (next.billingReminder !== billingReminder || next.billingHold !== billingHold
      || next.unreadAlerts !== unreadAlerts || next.unreadNews !== unreadNews) this.move(next)
  }

  /** How Nessie Family is drawn for this person, and everybody's colour. */
  dressFamily(family: FamilyLook): void {
    if (JSON.stringify(family) !== JSON.stringify(this.state.family)) this.move({ ...this.state, family })
  }

  /** The installation's sharing choice is independent of the person's team and profile. */
  showProductCounts(productCounts: NativeShellPresentation['productCounts']): void {
    if (productCounts !== this.state.productCounts) this.move({ ...this.state, productCounts })
  }

  /** The team picture of the theme in force, or null when the theme has none. */
  brand(logo: string | null): void {
    if (logo === this.logo) return
    this.logo = logo
    this.move({ ...this.state, teamAvatarUrl: this.openPicture() })
  }

  /** The picture of a team in the list: the one the shell shows for the open team, or its own. */
  teamPicture(team: Pictured): string | null { return team.active ? this.state.teamAvatarUrl : this.ownPicture(team) }

  /** The person replaced or removed their own picture, or that of the open team, on this device. */
  pictureReplaced(whose: 'person' | 'team'): void {
    if (whose === 'person') {
      return this.move({ ...this.state, accountPictureRevision: this.state.accountPictureRevision + 1 })
    }
    if (!this.team) return
    this.replaced.set(this.team.id, (this.replaced.get(this.team.id) ?? 0) + 1)
    this.move({
      ...this.state, teamAvatarUrl: this.openPicture(), teamAvatarRevision: this.state.teamAvatarRevision + 1,
    })
  }

  private openPicture(): string | null { return this.logo ?? (this.team ? this.ownPicture(this.team) : null) }

  private ownPicture({ id, image }: Pictured): string | null {
    return teamDirectoryImageUrl(image ?? undefined, this.replaced.get(id) ?? 0)
  }

  /** Nobody is signed in: the app shows its own colours and no name. */
  forget(): void {
    this.logo = null
    this.team = null
    // Only ever counts up: the screens fetch pictures again when it grows.
    this.move({ ...this.blank, accountPictureRevision: this.state.accountPictureRevision })
  }

  private move(next: NativeShellPresentation): void {
    if (next === this.state) return
    this.state = next
    for (const listener of [...this.listeners]) listener()
  }
}
