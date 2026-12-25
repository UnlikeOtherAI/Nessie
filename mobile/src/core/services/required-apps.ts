import type { CoreService, CoreServiceContext } from '../contract'
import { REQUIRED_APPS } from '../navigation/address'
import type { AppCore } from '../navigation/app-core'
import { readData, rowsOf, textOf } from '../navigation/read'
import { topOf, type NavState } from '../navigation/reducer'
import { startPulse, type Front, type Report } from './pulse'

const PENDING = '/api/v1/integrations/mandatory-actions'
export const REQUIRED_APPS_MS = 10 * 60_000

type Parts = {
  front: Front
  report: Report
  /** Access is held: nobody can connect anything now. */
  held(): boolean
}

const isOpen = (state: NavState, key: string): boolean =>
  Object.values(state.stacks).some(stack => stack.some(entry => entry.key === key))

/**
 * Asks a person to connect the apps their team requires, in a sheet that
 * `RequiredApps.swift` and `RequiredApps.kt` draw. Closing it is an answer for
 * as long as this session runs. After a visit to one of the apps it asks for
 * the rest, as the web does.
 */
export class RequiredApps {
  private core: Pick<AppCore, 'navigation'> | null = null

  constructor(private readonly parts: Parts) {}

  attach(core: Pick<AppCore, 'navigation'>): void { this.core = core }

  readonly service: CoreService = { name: 'required apps', start: context => {
    if (!this.core) throw new Error('The required apps start before the core that shows them.')
    // They are the team's own: a guest of one project is never asked.
    return context.session().me.context.standing === 'guest' ? () => {} : this.follow(this.core, context)
  } }

  private follow({ navigation }: Pick<AppCore, 'navigation'>, context: CoreServiceContext): () => void {
    const { front, held, report } = this.parts
    let outstanding = false
    let dismissed = false
    /** The sheet while it is up, and the screen it stands over. */
    let sheet: { key: string; over: string | undefined } | null = null
    /** The visit that took the sheet's place. Until it closes nothing is asked. */
    let visit: string | null = null

    const ask = (): void => {
      const { state } = navigation.getView()
      if (!outstanding || dismissed || sheet || visit !== null || state.sheet || held()) return
      navigation.open(REQUIRED_APPS)
      const opened = navigation.getView().state.sheet
      if (opened) sheet = { key: opened.key, over: topOf(state)?.key }
    }
    const pulse = startPulse({
      context, front, report, every: REQUIRED_APPS_MS,
      run: async wanted => {
        const rows = rowsOf(await readData(context.request, PENDING))
        if (!wanted()) return
        outstanding = rows.some(({ kind, targetId, title }) =>
          kind === 'connect_app' && textOf(targetId) !== '' && textOf(title) !== '')
        ask()
      },
    })
    const stop = navigation.subscribe(() => {
      const { state } = navigation.getView()
      if (sheet && state.sheet?.key !== sheet.key) {
        const top = topOf(state)?.key
        if (top !== undefined && top !== sheet.over) visit = top
        else if (!state.sheet) dismissed = true
        sheet = null
      } else if (visit !== null && !isOpen(state, visit)) {
        visit = null
        // The app may be connected by now, so the server says what is left.
        outstanding = false
        pulse.again()
      } else ask()
    })
    return () => {
      stop()
      pulse.stop()
    }
  }
}
