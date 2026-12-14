import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { EntryCard, EntryCardActions } from '../primitives/EntryCard'
import { EntryRetryButton } from '../primitives/EntryRetryButton'
import { TeamOpeningCard } from '../primitives/TeamOpeningCard'
import type { EntryIdentity } from '../../lib/entry-stage-store'

/** A gate handing over to the next one may take a commit; the stage does not blink for it. */
export const ENTRY_STAGE_GRACE_MS = 120
export const ENTRY_STAGE_FADE_MS = 200
/** When the stage owns recovery, this is when it offers the action. */
export const ENTRY_STAGE_SLOW_MS = 8_000

type Phase = 'hidden' | 'shown' | 'grace' | 'fade'

/**
 * The one waiting card, drawn over everything the app has on screen
 * (docs/navigation/overlays.md, "The entry stage"). It is up while `held`,
 * stays opaque through a short grace so one gate handing over to the next
 * never lowers it, then fades off the app beneath.
 *
 * A gate with a deadline supplies the screen that follows its wait. For an
 * unbounded wait, a stalled departure or an incoming handoff, the stage
 * replaces progress with the appropriate recovery action after the slow timer.
 *
 * It is drawn in place rather than portalled, at the top of the layer scale:
 * it sits above the router, where an overlay's Back and focus ownership have
 * nothing to register with. A wait that covers a screen somebody was using —
 * a team picked in the switcher — also opens the blocking overlay that owns
 * focus for it (layouts/admin-shell/TeamOpeningOverlay.tsx).
 */
export const EntryStageSurface = ({
  held, identity, worded, actions, hasDeadline, departing, redirectedToApp = false,
  onRetry, onOpenInBrowser, onPendingRetry, onSettled, onWayOut,
}: {
  held: boolean
  identity: EntryIdentity | null
  /** A team is being opened and the person's language is settled: say so. */
  worded: boolean
  /** The current wait's own way out, shown once it has run long. Without one the card offers a reload. */
  actions: ReactNode
  /** This gate replaces the wait with its own timeout screen. */
  hasDeadline: boolean
  /**
   * The document was told to leave. If it has not gone once the wait has run
   * long, the card offers Try again in place of any wait's own way out, for
   * as long as it has not gone.
   */
  departing: boolean
  /** The browser backgrounded while leaving, indicating the native app took the navigation. */
  redirectedToApp?: boolean
  /** Leave again. */
  onRetry: () => void | Promise<void>
  /** Leave again on a browser-only path that avoids native-app Universal Links. */
  onOpenInBrowser?: () => void | Promise<void>
  onPendingRetry?: () => Promise<void>
  /** No gate took the wait up within the grace: it is over, and the card is coming down. */
  onSettled: () => void
  /** Whether the card is offering a way out, so that whatever owns focus over the screen can give it up. */
  onWayOut: (offered: boolean) => void
}) => {
  const { t } = useTranslation('shell')
  const [phase, setPhase] = useState<Phase>(held ? 'shown' : 'hidden')
  const [slow, setSlow] = useState(false)
  // A live region announces a change to text it already holds, not text it
  // arrives with, so the words are put into it one commit after it mounts.
  const [announced, setAnnounced] = useState(false)
  // Derived while rendering, so the card is one element from the first hold to
  // the end of the fade: nothing is committed between a release and its grace.
  if (held && phase !== 'shown') setPhase('shown')
  else if (!held && phase === 'shown') setPhase('grace')

  useEffect(() => {
    if (phase === 'grace') {
      const timer = window.setTimeout(() => {
        onSettled()
        setPhase('fade')
      }, ENTRY_STAGE_GRACE_MS)
      return () => window.clearTimeout(timer)
    }
    if (phase === 'fade') {
      const timer = window.setTimeout(() => setPhase('hidden'), ENTRY_STAGE_FADE_MS)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [onSettled, phase])

  const visible = phase !== 'hidden'
  useEffect(() => {
    setAnnounced(visible)
    if (!visible) {
      setSlow(false)
      return undefined
    }
    const timer = window.setTimeout(() => setSlow(true), ENTRY_STAGE_SLOW_MS)
    return () => window.clearTimeout(timer)
  }, [visible])

  // The undecorated desktop window draws its own controls above a stage that is up.
  useEffect(() => {
    if (!visible) return undefined
    document.documentElement.setAttribute('data-entry-stage', '')
    return () => document.documentElement.removeAttribute('data-entry-stage')
  }, [visible])

  const redirected = Boolean(redirectedToApp && departing && phase === 'shown')
  const offered = redirected
    || (slow && phase === 'shown' && (departing || Boolean(onPendingRetry) || !hasDeadline))
  useEffect(() => {
    onWayOut(offered)
  }, [offered, onWayOut])

  // A resolved check gives way to its sign-in or recovery screen in this paint.
  if (!visible || (!held && (slow || hasDeadline))) return null
  const message = redirected ? t('tenantPortal.redirectedToApp')
    : !offered && worded ? t('tenantPortal.openingTeam') : null
  const wayOut = !offered ? null
    : redirected ? <>
      <EntryRetryButton label={t('tenantPortal.openInApp')} retry={onRetry} />
      {onOpenInBrowser ? (
        <EntryRetryButton className="team-opening__link" label={t('tenantPortal.openInBrowser')}
          retry={onOpenInBrowser} />
      ) : null}
    </>
      : departing ? <EntryRetryButton retry={onRetry} />
        : onPendingRetry ? <EntryRetryButton retry={onPendingRetry} />
          : actions ?? <EntryRetryButton retry={() => window.location.reload()} />
  return (
    <div className="entry-stage" data-leaving={phase === 'fade' ? 'true' : undefined}>
      {offered ? (
        <EntryCard identity={identity ?? undefined} landmark={false}>
          {redirected ? <p className="team-opening__message">{t('tenantPortal.redirectedToApp')}</p> : null}
          <EntryCardActions>{wayOut}</EntryCardActions>
        </EntryCard>
      ) : <TeamOpeningCard identity={identity} message={message} />}
      <p className="sr-only" role="status" aria-live="polite">{announced ? message : null}</p>
    </div>
  )
}
