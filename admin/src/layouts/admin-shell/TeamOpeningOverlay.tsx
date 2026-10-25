import { useId } from 'react'

import { OverlayPortal } from '../../components/overlays/OverlayPortal'
import { useOverlay } from '../../components/overlays/useOverlay'
import { TeamOpeningCard } from '../../components/primitives/TeamOpeningCard'

/** A pending team transition owns focus until it settles or leaves this document. */
export const TeamOpeningOverlay = ({ name, imageUrl, message }: {
  name: string
  imageUrl: string | null
  message: string
}) => {
  const overlay = useOverlay({ id: useId(), kind: 'blocking', label: message,
    open: true, dismissDisabled: true, onClose: () => undefined })
  return (
    <OverlayPortal>
      <div className="team-opening-overlay" ref={overlay.panelRef} style={overlay.layerStyle}
        role="dialog" aria-modal="true" aria-label={message} tabIndex={-1}>
        <TeamOpeningCard name={name} imageUrl={imageUrl} message={message} />
      </div>
    </OverlayPortal>
  )
}
