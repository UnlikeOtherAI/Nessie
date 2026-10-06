import { useTranslation } from 'react-i18next'
import { Icon, type IconName } from '../../primitives/icons'
import { MAX_ZOOM, MIN_ZOOM, zoomPercent } from '../../../lib/workflow-designer/viewport'

/**
 * The zoom cluster in the canvas's bottom-left corner: out, the level (which
 * is also the way back to 1:1), in, and fit. It is the one visible doorway to
 * what the wheel, the keyboard and a pinch do, so it is small and never in the
 * way of the steps. Targets grow to 44 px under a finger (`styles.css`).
 */

type WorkflowCanvasControlsProps = {
  onFit: () => void
  onResetZoom: () => void
  onZoomIn: () => void
  onZoomOut: () => void
  zoom: number
}

const controlClass =
  'workflow-canvas-control inline-flex items-center justify-center rounded-md text-[var(--tx2)] '
  + 'transition-colors hover:enabled:bg-[var(--overlay)] hover:enabled:text-[var(--tx)] '
  + 'disabled:opacity-40'

const ControlButton = ({
  disabled = false,
  icon,
  label,
  onClick,
}: {
  disabled?: boolean
  icon: IconName
  label: string
  onClick: () => void
}) => (
  <button
    aria-label={label}
    className={controlClass}
    disabled={disabled}
    onClick={onClick}
    title={label}
    type="button"
  >
    <Icon name={icon} size="md" />
  </button>
)

export const WorkflowCanvasControls = ({
  onFit,
  onResetZoom,
  onZoomIn,
  onZoomOut,
  zoom,
}: WorkflowCanvasControlsProps) => {
  const { t } = useTranslation('workflows')
  const percent = zoomPercent(zoom)
  return (
    <div
      aria-label={t('zoomControls')}
      className="absolute bottom-3 left-3 z-30 flex items-center gap-px rounded-lg border border-[var(--line)] bg-[var(--surface-inverse)] p-0.5 shadow-[0_1px_2px_var(--scrim-weak)]"
      data-workflow-canvas-control
      role="group"
    >
      <ControlButton disabled={zoom <= MIN_ZOOM} icon="minus" label={t('zoomOut')} onClick={onZoomOut} />
      <button
        aria-label={t('resetZoom', { percent })}
        className={`${controlClass} min-w-12 px-1.5 text-[11px] font-medium tabular-nums`}
        data-testid="workflow-zoom-level"
        onClick={onResetZoom}
        title={t('resetZoom', { percent })}
        type="button"
      >
        {percent}%
      </button>
      <ControlButton disabled={zoom >= MAX_ZOOM} icon="plus" label={t('zoomIn')} onClick={onZoomIn} />
      <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-[var(--sep)]" />
      <ControlButton icon="expand" label={t('fitView')} onClick={onFit} />
    </div>
  )
}
