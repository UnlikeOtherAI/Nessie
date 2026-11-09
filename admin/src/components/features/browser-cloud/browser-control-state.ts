import type { CloudBrowserSessionDetail } from '../../../lib/api-client'
import type { BrowserControl } from '../../../facades/browser-cloud/hooks'

/**
 * Who is at a browser's controls, as the person looking at it would say it.
 *
 * - `you` — this window holds the controls and can drive.
 * - `youElsewhere` — the server says the controls are yours, but another
 *   window or tab of yours holds them (or this one lost its claim).
 * - `agent` — the agent is running in it and nobody has stepped in.
 * - `someone` — another person is driving; nobody else can take over until
 *   they hand back.
 * - `nobody` — open, with nobody at the controls.
 *
 * One answer for every face of the browser — the column, full screen, the
 * conversation's miniature and a popped-out window — so they cannot disagree
 * about who is driving.
 */
export type BrowserController = 'you' | 'youElsewhere' | 'agent' | 'someone' | 'nobody'

export type BrowserControlState = {
  controller: BrowserController
  /** The browser is live and this person may drive it at all. */
  canOperate: boolean
  /** Take control is available now: nobody else is at the controls. */
  canTake: boolean
  live: boolean
}

type ControlSession = Pick<
  CloudBrowserSessionDetail,
  'canControl' | 'controlLeaseActive' | 'controlledByUserId' | 'runId' | 'status' | 'viewerMode'
>

export const isLiveBrowserSession = (session: Pick<ControlSession, 'status'> | undefined): boolean =>
  session?.status === 'active' || session?.status === 'allocating'

export const browserControlState = (
  session: ControlSession | undefined,
  control: Pick<BrowserControl, 'controlling'>,
): BrowserControlState => {
  const live = isLiveBrowserSession(session)
  if (!session || !live) return { canOperate: false, canTake: false, controller: 'nobody', live }
  const holdsLease = session.viewerMode === 'controller' && session.controlLeaseActive
  const controller: BrowserController = holdsLease
    ? control.controlling ? 'you' : 'youElsewhere'
    : session.controlLeaseActive && session.controlledByUserId !== null
      ? 'someone'
      : session.runId !== null ? 'agent' : 'nobody'
  const canOperate = session.canControl
  return { canOperate, canTake: canOperate && controller !== 'you' && controller !== 'someone', controller, live }
}
