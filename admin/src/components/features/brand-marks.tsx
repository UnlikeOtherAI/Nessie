import type { CSSProperties } from 'react'
import { BRAND_MARKS, type BrandMarkName } from '../../lib/brand-marks'

/** Renders a decorative third-party brand or platform mark from `BRAND_MARKS`. */
export const BrandGlyph = ({
  className,
  name,
  style,
}: {
  className?: string
  name: BrandMarkName
  style?: CSSProperties
}) => {
  const mark = BRAND_MARKS[name]
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="currentColor"
      focusable="false"
      style={style}
      viewBox={mark.viewBox}
    >
      <path d={mark.d} />
    </svg>
  )
}
