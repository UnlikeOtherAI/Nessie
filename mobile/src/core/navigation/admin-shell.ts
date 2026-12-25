import type { AdminHostNotice, AdminHostShell } from '../../admin-host'
import type { AppCore } from './app-core'

/** What the app does for the hosted Admin controllers besides navigation. */
export const adminShellOf = (
  core: Pick<AppCore, 'chrome' | 'signOut' | 'store' | 'switchTeam'>, notice: (notice: AdminHostNotice) => void,
): AdminHostShell => ({
  notice,
  renew: async rejected => {
    const session = core.store.session()
    if (!session || session.token !== rejected) return session?.token ?? null
    const outcome = await core.store.restore(session.slot)
    return outcome.kind === 'signed-in' ? outcome.session.token : null
  },
  sessionRefused: code => core.store.refuse(code),
  signOut: () => core.signOut(),
  switchTeam: async team => { await core.switchTeam(team) },
  meChanged: me => {
    const session = core.store.session()
    if (session) core.store.learnMe(session.generation, me)
  },
  pictureChanged: whose => core.chrome.pictureReplaced(whose),
})
