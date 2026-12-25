import type { CoreService, CoreServiceContext } from '../contract'
import type { AppCore } from '../navigation/app-core'
import { pathnameOf } from '../navigation/address'
import { fieldsOf, readData, ReadRefusedError, rowsOf, textOf } from '../navigation/read'
import { topOf } from '../navigation/reducer'
import { startPulse, type Front, type Report } from './pulse'

export type PresenceCore = Pick<AppCore, 'chrome' | 'navigation'>

const PRESENCE = '/api/v1/identity/presence'
const HEARTBEAT = `${PRESENCE}/heartbeat`
export const PRESENCE_MS = 25_000

/** Where a person chooses how available they are, or the status others see. */
const isStatusScreen = (address: string | undefined): boolean =>
  address !== undefined && ['/account-menu', '/settings/status'].includes(pathnameOf(address))

/**
 * Tells the others that this person is here for as long as the app is in
 * front of them, and shows them their own state and status the way the others
 * see it. A person who chose Away stays away.
 */
export class PresenceKeeper {
  private core: PresenceCore | null = null

  constructor(private readonly parts: { front: Front; report: Report }) {}

  attach(core: PresenceCore): void { this.core = core }

  readonly service: CoreService = { name: 'presence', start: context => {
    if (!this.core) throw new Error('Presence starts before the core that shows it.')
    return this.keep(this.core, context)
  } }

  private keep(core: PresenceCore, context: CoreServiceContext): () => void {
    const send = async (active: boolean): Promise<void> => {
      await readData(context.request, HEARTBEAT, { method: 'POST', body: { active } })
    }
    const pulse = startPulse({
      context, ...this.parts, every: PRESENCE_MS,
      run: async wanted => {
        try {
          await send(true)
          const users = rowsOf(fieldsOf(await readData(context.request, PRESENCE)).users)
          if (!wanted()) return
          const own = users.find(({ userId }) => userId === context.session().me.user.id)
          core.chrome.appear(own?.manualState === 'away' ? 'away' : 'online', textOf(own?.statusEmoji) || null)
        } catch (error) {
          // Without an answer of any kind there is no connection, and nobody else sees this person here.
          if (wanted() && !(error instanceof ReadRefusedError)) core.chrome.appear('offline')
          throw error
        }
      },
      leave: () => send(false),
    })
    const shown = (): string | undefined => {
      const { state } = core.navigation.getView()
      return state.sheet?.address ?? topOf(state)?.address
    }
    let at = shown()
    const stop = core.navigation.subscribe(() => {
      const next = shown()
      if (next === at) return
      if (isStatusScreen(at)) pulse.again()
      at = next
    })
    return () => {
      stop()
      pulse.stop()
    }
  }
}
