import type { TeamPicker, TeamPickerRow } from '../../modules/nessie-chat/catalogue.generated'

export type TeamPickerSnapshot = { owner: string; revision: number; model: TeamPicker }

/** Which team a row opens; the user is null for the account that is signed in now. */
export type TeamPickerTeam = { user: string | null; organization: string; team: string }
/** That team as its row shows it, for the header until the team's own data is there. */
export type TeamPickerOpening = TeamPickerTeam & { name: string; photo: string }

/** The owner of a sheet the app opened before the page had anything to put in it. */
export const WAITING_OWNER = 'waiting'
/** How long the page is waited for before a sheet with nothing in it closes. One with rows stays. */
export const PAGE_PATIENCE_MS = 30_000
/** How long a pressed row is marked when the page never says it is busy with it. */
export const PRESS_PATIENCE_MS = 5_000

const NOTHING_YET: TeamPicker = {
  title: '', closeLabel: '', emptyLabel: '', invitationsTitle: '', acceptLabel: '', acceptingLabel: '',
  loading: true, busy: false, teams: [], invitations: [],
}

/** A team's row id is `<account>:<organization>:<team>` (`teamKey` in the admin). */
export const teamOfRow = (id: string): TeamPickerTeam | null => {
  const [account, organization, team, ...rest] = id.split(':')
  if (!account || !organization || !team || rest.length) return null
  return { user: account === 'current' ? null : account, organization, team }
}

const offers = (model: TeamPicker, id: string): boolean =>
  id === 'add' ? model.addLabel !== undefined
    : [...model.teams, ...model.invitations].some(row => row.id === id || 'decline/' + row.id === id)

const settled = (model: TeamPicker): TeamPicker => {
  const quiet = (row: TeamPickerRow): TeamPickerRow => ({ ...row, busy: false })
  return {
    ...model, busy: false, error: undefined, teams: model.teams.map(quiet), invitations: model.invitations.map(quiet),
  }
}

/**
 * The rows after a switch, the open team first as the page lists them. Another account's rows are named
 * after the account, so those are read again.
 */
const switched = (model: TeamPicker, id: string): TeamPicker | null => {
  if (!model.teams.some(row => row.id === id)) return model
  if (teamOfRow(id)?.user !== null) return null
  const teams = model.teams.map(row => ({ ...row, selected: row.id === id }))
  return { ...model, teams: [...teams.filter(row => row.selected), ...teams.filter(row => !row.selected)] }
}

type Effects = {
  /** Hand a press to the page's own picker. */
  command: (snapshot: TeamPickerSnapshot, id: string) => void
  /** The team the page was just asked to open; null when it did not open it. */
  opening: (team: TeamPickerOpening | null) => void
  /** Nobody waits for the page to open its picker any more. */
  cancel: () => void
  changed: (shown: TeamPickerSnapshot | null) => void
}

/**
 * The team switcher as the person sees it. The page owns the teams and the switch itself, but it can be
 * loading, or busy with something else, when the switcher is pressed. The sheet is therefore the app's:
 * it opens at once with the rows it had last, keeps a press made meanwhile for as long as the page takes,
 * and hands it over when the page's own rows arrive.
 */
export class TeamPickerSession {
  private live: TeamPickerSnapshot | null = null
  private last: TeamPicker | null = null
  private requested = false
  /** Closed before the page answered: the page's picker is closed as soon as it opens. */
  private dismissed = false
  /** The page's picker the person has closed, until the page has closed it too. */
  private declined: string | null = null
  /** The pressed row; `error` is what the sheet already said when it was handed over. */
  private choice: { id: string; sent: boolean; busy: boolean; error?: string } | null = null
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly effects: Effects) {}

  get waiting(): boolean { return this.requested && this.live === null }

  get shown(): TeamPickerSnapshot | null {
    if (this.live) return { ...this.live, model: this.marked(this.live.model) }
    if (!this.requested) return null
    return { owner: WAITING_OWNER, revision: 0, model: this.marked({ ...(this.last ?? NOTHING_YET), loading: true }) }
  }

  /** The person pressed the switcher. True when the page has to be asked for its picker. */
  request(): boolean {
    if (this.live || this.requested) return false
    this.requested = true
    this.dismissed = false
    this.awaitPage()
    this.effects.changed(this.shown)
    return true
  }

  receive(snapshot: TeamPickerSnapshot): void {
    if (snapshot.owner === this.declined) return
    if (this.dismissed) {
      this.dismissed = false
      this.declined = snapshot.owner
      this.effects.command(snapshot, 'close')
      return
    }
    if (this.waiting) this.after(0, null)
    this.live = snapshot
    this.last = settled(snapshot.model)
    this.followChoice(snapshot)
    this.effects.changed(this.shown)
  }

  /** The page closed its picker: after a switch, a sign-out, or because it was asked to. */
  withdraw(owner: string): void {
    if (owner === this.declined) this.declined = null
    if (this.live?.owner !== owner) return
    this.finish()
  }

  press(owner: string, id: string): void {
    if (owner !== WAITING_OWNER && owner !== this.live?.owner) return
    // The team the person is in is open already: there is nothing to ask the page for.
    if (id === 'close' || this.shown?.model.teams.some(row => row.id === id && row.selected)) {
      if (!this.live) {
        this.abandon()
        return
      }
      this.declined = this.live.owner
      this.effects.command(this.live, 'close')
      this.finish()
      return
    }
    if (!this.live && !this.requested) return
    this.choice = { id, sent: false, busy: false }
    if (this.live) this.followChoice(this.live)
    this.effects.changed(this.shown)
  }

  /** The document is gone. A switch it was asked for goes on in the next one; a question stays open. */
  documentLeft(): void {
    this.declined = null
    this.dismissed = false
    if (!this.live) return
    if (!this.requested || this.choice?.sent) {
      this.finish()
      return
    }
    this.live = null
    this.awaitPage()
    this.effects.changed(this.shown)
  }

  /** Signed out: nobody's teams are kept. */
  forget(): void {
    this.last = null
    this.choice = null
    if (this.live || this.requested) this.finish()
    this.last = null
  }

  private marked(model: TeamPicker): TeamPicker {
    const id = this.choice?.id
    if (!id) return model
    const mark = (row: TeamPickerRow): TeamPickerRow => row.id === id ? { ...row, busy: true } : row
    return { ...model, teams: model.teams.map(mark), invitations: model.invitations.map(mark) }
  }

  private followChoice(snapshot: TeamPickerSnapshot): void {
    const { choice } = this
    if (!choice) return
    const { model } = snapshot
    if (choice.sent) {
      if (model.busy) choice.busy = true
      else if (choice.busy || (model.error !== undefined && model.error !== choice.error)) {
        this.choice = null
        this.effects.opening(null)
      }
      return
    }
    // A kept row can be gone. That is known once the page has read every account's teams.
    if (!offers(model, choice.id)) {
      if (!model.loading) this.choice = null
      return
    }
    choice.sent = true
    choice.error = model.error
    const row = model.teams.find(team => team.id === choice.id)
    const team = row && !row.selected ? teamOfRow(row.id) : null
    if (row && team) this.effects.opening({ ...team, name: row.title, photo: row.image ?? '' })
    this.after(PRESS_PATIENCE_MS, () => {
      if (this.choice !== choice || choice.busy) return
      this.choice = null
      this.effects.changed(this.shown)
    })
    this.effects.command(snapshot, choice.id)
  }

  /** An empty sheet says nothing and is not left up. Rows can be read and pressed while the page loads. */
  private awaitPage(): void {
    if (this.last) this.after(0, null)
    else this.after(PAGE_PATIENCE_MS, () => this.abandon())
  }

  private abandon(): void {
    if (!this.waiting) return
    this.dismissed = true
    this.effects.cancel()
    this.finish()
  }

  private finish(): void {
    this.after(0, null)
    if (this.choice?.sent && this.last) this.last = switched(this.last, this.choice.id)
    this.live = null
    this.requested = false
    this.choice = null
    this.effects.changed(this.shown)
  }

  private after(delay: number, run: (() => void) | null): void {
    clearTimeout(this.timer)
    this.timer = run ? setTimeout(run, delay) : undefined
  }
}

/**
 * Open the page's own picker as soon as the page can. The same request runs again in a new document, and
 * may reach one document twice, so it opens the picker once: the page's control is a toggle. It goes on
 * asking until it is cancelled, because the person can wait in front of the open sheet.
 */
export const openTeamPickerScript = (request: number): string => '(()=>{const w=window,id=' + request
  + ';if(w.__nessieTeamPickerAsked===id||w.__nessieTeamPickerOpened===id)return;'
  + 'w.__nessieTeamPickerAsked=id;const open=()=>{if(w.__nessieTeamPickerAsked!==id)return;'
  + 'if(w.__nessieToggleTeamMenu){w.__nessieTeamPickerAsked=0;w.__nessieTeamPickerOpened=id;w.__nessieToggleTeamMenu(16);return}'
  + 'setTimeout(open,100)};open()})()'

export const cancelTeamPickerScript = 'window.__nessieTeamPickerAsked=0'
