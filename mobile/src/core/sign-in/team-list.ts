import type { TeamPicker, TeamPickerRow } from '../../../modules/nessie-chat/catalogue.generated'
import type { MeResponse, SignedInAccount } from '../contract'
import type { AppCore } from '../navigation/app-core'
import { fill } from '../navigation/copy'
import { SessionEndedError } from '../session/request'
import { accountLabel, readMeAgain } from '../session/me'
import { interfaceOfApp, reachableTeams, type ReachableTeam } from '../session/teams'
import type { SignInCopy } from './copy'
import type { Entrance } from './entrance'
import { declineInvitation, invitationLabel, invitationsOf, type Invitation } from './invitations'

type OtherAccount = Pick<SignedInAccount, 'slot' | 'user'>
type Row = ReachableTeam & {
  key: string
  /** Set for a team of another account of this device. */
  account: OtherAccount | null
}

/**
 * The teams of every account of this device. Somebody with a personal and a
 * work account picks a team, not an account. The open team comes first; the
 * same person signed in twice adds nothing twice.
 */
export const teamRows = (me: MeResponse, accounts: readonly SignedInAccount[], app: 'nessie' | 'family'): Row[] => {
  const scope = interfaceOfApp(app)
  const own = reachableTeams(me, scope).map(team => ({ ...team, key: `current:${team.id}`, account: null }))
  const seen = new Set([me.user.id])
  const others = accounts.flatMap(account => {
    if (seen.has(account.user.id)) return []
    seen.add(account.user.id)
    return reachableTeams(account, scope)
      .map(team => ({ ...team, key: `${account.user.id}:${team.id}`, account }))
  })
  return [...own.filter(({ active }) => active), ...own.filter(({ active }) => !active), ...others]
}

/** What a native list draws. A press names the revision it was made on, so a list that moved is never misread. */
export type TeamListSnapshot = { owner: string; revision: number; model: TeamPicker }

type ListCore = Pick<AppCore, 'store' | 'request' | 'switchTeam'> & { chrome: Pick<AppCore['chrome'], 'teamPicture'> }

type Input = {
  /** Another one for each time the list opens. */
  owner: string
  core: ListCore
  entrance: Pick<Entrance, 'accept' | 'openCreate' | 'flow'>
  app: 'nessie' | 'family'
  copy: SignInCopy
  report(error: unknown): void
  /** The list has done what it was opened for. */
  close(): void
}

type ListState = {
  accounts: readonly SignedInAccount[]
  loading: boolean
  /** The row or invitation that is on its way. */
  busy: string | null
  error: string | null
  /** The provider of a session that cannot add a team by itself. */
  providerId: string | null
}

/** What the open team list shows, and what a press in it does. It lives as long as the list is open. */
export class TeamList {
  private state: ListState = { accounts: [], loading: true, busy: null, error: null, providerId: null }
  private readonly listeners = new Set<() => void>()
  private snapshot: TeamListSnapshot | null = null
  private revision = 0

  constructor(private readonly input: Input) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    const stop = this.input.core.store.subscribe(() => this.changed())
    return () => {
      stop()
      this.listeners.delete(listener)
    }
  }

  /** The same object until something changes. Null when nobody is signed in any more. */
  getSnapshot = (): TeamListSnapshot | null => {
    if (this.snapshot) return this.snapshot
    const model = this.draw()
    return this.snapshot = model && { owner: this.input.owner, revision: this.revision += 1, model }
  }

  /** Opening the list is the moment to ask what teams there are now, so everything is read again. */
  async load(): Promise<void> {
    const { core, entrance, report } = this.input
    const quiet = (error: unknown): void => { if (!(error instanceof SessionEndedError)) report(error) }
    await Promise.all([
      readMeAgain(core.store, core.request).catch(quiet),
      core.store.accounts().then(accounts => this.set({ accounts }), quiet),
      entrance.flow.providers().then(answer => {
        if ('providers' in answer) this.set({ providerId: answer.providers[0]?.providerId ?? null })
      }),
    ])
    this.set({ loading: false })
  }

  /** A press in the list, by the id of its row. */
  press(id: string, revision?: number | null): void {
    const session = this.input.core.store.session()
    if (!session || this.state.busy !== null) return
    if (id === 'close') return this.input.close()
    if (revision !== undefined && revision !== null && revision !== this.revision) return
    if (id === 'add') return this.add(session.me)
    const row = this.rows().find(({ key }) => key === id)
    if (row) return this.run(id, () => this.open(row))
    const invitation = this.invitations().find(({ inviteId }) => id.endsWith(`invite/${inviteId}`))
    if (!invitation) return
    const { copy, core, entrance } = this.input
    if (id === `decline/invite/${invitation.inviteId}`) {
      this.run(`invite/${invitation.inviteId}`, async () => {
        await declineInvitation(core.request, invitation)
        await readMeAgain(core.store, core.request)
      }, copy.invitations.declineFailed)
    } else if (id === `invite/${invitation.inviteId}`) {
      this.run(id, async () => {
        await entrance.accept(invitation)
        this.input.close()
      }, copy.invitations.acceptFailed)
    }
  }

  private async open({ account, active, choice }: Row): Promise<void> {
    const { copy, core, close } = this.input
    if (account) {
      const outcome = await core.store.switchAccount(account.slot)
      if (outcome.kind !== 'signed-in') {
        this.set({ error: fill(copy.teams.switchAccountFailed, { email: accountLabel(account.user) }) })
        return
      }
    }
    // Another account opens in the team it was in. Only a different one needs a switch of its own.
    if (active || (await core.switchTeam(choice)).kind === 'signed-in') close()
  }

  private add(me: MeResponse): void {
    const { close, entrance } = this.input
    const { providerId } = this.state
    close()
    // Only a session of the provider can make a team there. Any other one first becomes such a session.
    if (me.auth.providerType === 'uoa') entrance.openCreate()
    else if (providerId) void entrance.flow.start(providerId, { kind: 'sign-in' })
  }

  private run(busy: string, work: () => Promise<void>, failed = this.input.copy.entry.unavailable): void {
    this.set({ busy, error: null })
    work().catch((error: unknown) => {
      if (error instanceof SessionEndedError) return
      this.input.report(error)
      this.set({ error: failed })
    }).finally(() => this.set({ busy: null }))
  }

  private rows(): Row[] {
    const session = this.input.core.store.session()
    return session ? teamRows(session.me, this.state.accounts, this.input.app) : []
  }

  private invitations(): Invitation[] {
    const session = this.input.core.store.session()
    return session ? invitationsOf(session.me, interfaceOfApp(this.input.app)) : []
  }

  private draw(): TeamPicker | null {
    const { app, copy } = this.input
    const { busy, error, loading, providerId } = this.state
    if (!this.input.core.store.session()) return null
    const row = ({ account, active, id, image, key, label, organization, organizationWide }: Row): TeamPickerRow => {
      const selected = active && account === null
      const picture = this.input.core.chrome.teamPicture({ id, image, active: selected })
      return {
        id: key, title: label ?? copy.teams.team, selected, busy: key === busy,
        ...(organizationWide ? { organizationMarker: copy.teams.organisationWide } : {}),
        ...detail([organization?.trim(), account?.user.email]),
        ...(picture ? { image: picture } : {}),
      }
    }
    return {
      title: copy.teams.title, closeLabel: copy.teams.close, emptyLabel: copy.teams.empty, loading,
      teams: this.rows().map(row),
      invitationsTitle: copy.invitations.title, acceptLabel: copy.invitations.accept,
      declineLabel: copy.invitations.decline, acceptingLabel: copy.invitations.accepting,
      invitations: this.invitations().map(invitation => {
        const id = `invite/${invitation.inviteId}`
        return {
          id, title: invitationLabel(invitation), selected: false, busy: id === busy,
          ...detail([invitation.invitedBy && fill(copy.invitations.invitedBy, { name: invitation.invitedBy })]),
        }
      }),
      // The list of the family app offers no new family, as on the web.
      ...(app === 'nessie' && providerId ? { addLabel: copy.teams.create } : {}),
      ...(error ? { error } : {}),
      busy: busy !== null,
    }
  }

  private set(next: Partial<ListState>): void {
    this.state = { ...this.state, ...next }
    this.changed()
  }

  private changed(): void {
    this.snapshot = null
    for (const listener of [...this.listeners]) listener()
  }
}

const detail = (parts: readonly (string | null | undefined)[]): { detail?: string } => {
  const text = parts.filter(Boolean).join(' · ')
  return text ? { detail: text } : {}
}
