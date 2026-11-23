import { useState } from 'react'
import { useTranslation } from 'react-i18next'

type BrowserWindowLightsProps = {
  onClose: () => void
  onMinimise: () => void
  /** Absent where there is no window to pop out into: the green light is not drawn. */
  onPopOut?: (() => void) | undefined
  /** A pointer or focus reached the lights: the window they pop out into starts loading. */
  onReach?: (() => void) | undefined
}

/**
 * The miniature's window controls: one quiet dot that opens into the three
 * lights a desktop window has — close, minimise, and a window of its own.
 *
 * The dot stays out of the picture's way until a pointer reaches it or focus
 * lands on it; then the lights unfold from it. A tap on a touch screen, where
 * nothing hovers, opens them the same way. They are the same lights the
 * desktop window frame draws (`.desktop-window-control--*`), so a person who
 * knows one knows the other.
 */
export const BrowserWindowLights = ({ onClose, onMinimise, onPopOut, onReach }: BrowserWindowLightsProps) => {
  const { t } = useTranslation('browserCloud')
  const [pinnedOpen, setPinnedOpen] = useState(false)
  const act = (action: () => void) => (event: React.MouseEvent) => {
    event.stopPropagation()
    setPinnedOpen(false)
    action()
  }
  return (
    <div
      className="browser-window-lights"
      data-open={pinnedOpen ? 'true' : 'false'}
      onClick={(event) => event.stopPropagation()}
      onFocus={onReach}
      onMouseLeave={() => setPinnedOpen(false)}
      onPointerEnter={onReach}
      role="group"
      aria-label={t('pip.windowControls')}
    >
      <button
        aria-expanded={pinnedOpen}
        aria-label={t('pip.windowControls')}
        className="browser-window-lights-dot"
        onClick={() => setPinnedOpen((open) => !open)}
        type="button"
      />
      <div className="browser-window-lights-set desktop-window-controls">
        <button
          aria-label={t('pip.close')}
          className="desktop-window-control desktop-window-control--close"
          onClick={act(onClose)}
          title={t('pip.close')}
          type="button"
        >
          <span aria-hidden="true">×</span>
        </button>
        <button
          aria-label={t('pip.minimise')}
          className="desktop-window-control desktop-window-control--minimize"
          onClick={act(onMinimise)}
          title={t('pip.minimise')}
          type="button"
        >
          <span aria-hidden="true">−</span>
        </button>
        {onPopOut ? (
          <button
            aria-label={t('pip.popOut')}
            className="desktop-window-control desktop-window-control--maximize"
            onClick={act(onPopOut)}
            title={t('pip.popOut')}
            type="button"
          >
            <span aria-hidden="true">↗</span>
          </button>
        ) : null}
      </div>
    </div>
  )
}
