import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { OverlayPortal } from '../../components/overlays/OverlayPortal'
import { useOverlay } from '../../components/overlays/useOverlay'

/**
 * A team somebody picked is being opened over the screen they picked it on.
 * The entry stage draws the wait; this is the blocking overlay that owns it
 * while that screen is still there: focus moves off the picker and cannot
 * reach what the card covers, Escape does not dismiss a switch in flight, and
 * focus returns to the picker if the switch is refused. It draws nothing of
 * its own, and registers no Back: it sits above the router, and the screen
 * whose Back it would guard is inert beneath the stage.
 */
export const TeamOpeningOverlay = () => {
  const { t } = useTranslation('shell')
  const message = t('tenantPortal.openingTeam')
  const overlay = useOverlay({ id: useId(), kind: 'blocking', label: message,
    open: true, dismissDisabled: true, onClose: () => undefined })
  return (
    <OverlayPortal>
      <div className="team-opening-overlay" ref={overlay.panelRef} style={overlay.layerStyle}
        role="dialog" aria-modal="true" aria-label={message} tabIndex={-1} />
    </OverlayPortal>
  )
}
