import { ICONS, type IconName } from './registry'

/**
 * The sizes a mark is drawn at. `xs` is a disclosure chevron, `md` a mark
 * beside a label, `lg` one that stands alone in a 20px box.
 */
export const ICON_SIZES = { xs: 10, sm: 14, md: 16, lg: 20 } as const

export type IconSize = keyof typeof ICON_SIZES

/**
 * The line every mark is drawn with, in pixels on screen. The design system's
 * 1.8 stroke on a 24 × 24 grid is this line at 16px, and holding the line
 * rather than the stroke is what keeps a 10px chevron from thinning to a hair
 * beside the 16px mark it sits next to.
 */
export const ICON_LINE_PX = 1.2

type IconProps = {
  className?: string
  /** A solid shape rather than an outline: a star that is on. */
  filled?: boolean
  name: IconName
  size?: IconSize
  /**
   * What the mark says, for a mark that stands without words. Absent, it is
   * decoration and hidden from assistive technology: the label beside it
   * already says it.
   */
  title?: string
}

/**
 * One navigation or action mark, by name. The colour is the text colour of
 * whatever holds it, so a row's own state — resting, selected, disabled —
 * reaches its mark without the mark knowing about any of them.
 */
export const Icon = ({ className, filled = false, name, size = 'md', title }: IconProps) => {
  const Drawing = ICONS[name]
  return (
    <Drawing
      absoluteStrokeWidth
      aria-hidden={title ? undefined : true}
      className={['shrink-0', className ?? ''].filter(Boolean).join(' ')}
      data-icon={name}
      fill={filled ? 'currentColor' : 'none'}
      role={title ? 'img' : undefined}
      size={ICON_SIZES[size]}
      strokeWidth={ICON_LINE_PX}
    >
      {title ? <title>{title}</title> : null}
    </Drawing>
  )
}
