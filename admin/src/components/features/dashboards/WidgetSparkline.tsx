/**
 * A trend in one line, for a number card.
 *
 * Hand-drawn SVG rather than a chart: a page of number cards must not pay for
 * the chart bundle, and a sparkline has no axes, legend or tooltip to need it.
 * The path stretches to whatever box the card gives it; the end dot is an HTML
 * element so stretching never turns it into an ellipse.
 */

const WIDTH = 100
const HEIGHT = 32
const INSET = 4
/** The line stops short of the edge so the end dot and its ring stay inside. */
const REACH = 96

export const Sparkline = ({
  values,
  color,
  label,
}: {
  values: number[]
  color: string
  label: string
}) => {
  if (values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min
  const points = values.map((value, index) => ({
    x: (index / (values.length - 1)) * REACH,
    // A flat series is a level line through the middle, not one along the floor.
    y: span === 0 ? HEIGHT / 2 : INSET + (1 - (value - min) / span) * (HEIGHT - INSET * 2),
  }))
  const line = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(' ')
  const last = points[points.length - 1] ?? { x: REACH, y: HEIGHT / 2 }

  return (
    <div aria-label={label} className="dashboard-stat-spark" data-testid="stat-spark" role="img">
      <div className="dashboard-stat-spark-plot">
      <svg
        aria-hidden
        className="absolute inset-0 h-full w-full"
        preserveAspectRatio="none"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      >
        <path d={`${line} L${last.x.toFixed(2)} ${HEIGHT} L0 ${HEIGHT} Z`} fill={color} opacity="0.12" />
        <path
          d={line}
          fill="none"
          stroke={color}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.75"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span
        aria-hidden
        className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          left: `${last.x}%`,
          top: `${(last.y / HEIGHT) * 100}%`,
          background: color,
          boxShadow: '0 0 0 2px var(--panel)',
        }}
      />
      </div>
    </div>
  )
}
