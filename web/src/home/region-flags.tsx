// The hosting-region badge's flags, drawn for the quarter disc they fill.
//
// Each is a 100 × 100 square of which the page shows a quarter circle centred
// on the top corner the badge sits in — the right one, or the left one where
// the page reads right to left. A flag is drawn for that corner rather than
// mirrored, because a mirrored flag is a different flag: the Union Jack's red
// diagonals sit on the other side of their white ones, and the Stars and
// Stripes keeps its stars at the hoist.
import type { ReactNode } from 'react'
import type { HostingRegionKey } from './hosting-regions'

type Corner = 'left' | 'right'

/** A five-pointed star standing on two points, as on both flags that have one. */
const star = (cx: number, cy: number, radius: number): string =>
  Array.from({ length: 10 }, (_, index) => {
    const reach = index % 2 === 0 ? radius : radius * 0.382
    const angle = (index * Math.PI) / 5 - Math.PI / 2
    return `${(cx + reach * Math.cos(angle)).toFixed(2)},${(cy + reach * Math.sin(angle)).toFixed(2)}`
  }).join(' ')

/** Three of the twelve stars: the quarter of the ring that falls inside the disc. */
const europe = (corner: Corner): ReactNode => {
  const centre = corner === 'right' ? 100 : 0
  const inward = corner === 'right' ? -1 : 1
  return (
    <>
      <rect fill="#003399" height="100" width="100" />
      {[15, 45, 75].map((degrees) => {
        const angle = (degrees * Math.PI) / 180
        return (
          <polygon
            fill="#ffcc00"
            key={degrees}
            points={star(centre + inward * 62 * Math.cos(angle), 62 * Math.sin(angle), 10.5)}
          />
        )
      })}
    </>
  )
}

/**
 * A lower quarter of the Union Jack, its centre on the corner: half of each
 * arm of the cross along the two straight edges and one arm of the saltire
 * between them. The red diagonal lies below the white one's centre line by
 * the hoist and above it by the fly.
 */
const britain = (corner: Corner): ReactNode => {
  const centre = corner === 'right' ? 100 : 0
  const far = 100 - centre
  const shiftX = 4.71
  const shiftY = corner === 'right' ? 4.71 : -4.71
  return (
    <>
      <rect fill="#012169" height="100" width="100" />
      <line stroke="#fff" strokeWidth="40" x1={centre} x2={far} y1="0" y2="100" />
      <line
        stroke="#c8102e"
        strokeWidth="13.33"
        x1={centre + shiftX}
        x2={far + shiftX}
        y1={shiftY}
        y2={100 + shiftY}
      />
      <rect fill="#fff" height="33.33" width="100" />
      <rect fill="#fff" height="100" width="33.33" x={corner === 'right' ? 66.67 : 0} />
      <rect fill="#c8102e" height="20" width="100" />
      <rect fill="#c8102e" height="100" width="20" x={corner === 'right' ? 80 : 0} />
    </>
  )
}

const stripe = 100 / 13

/** The hoist end of the Stars and Stripes: the union, and the stripes beside and below it. */
const america = (): ReactNode => (
  <>
    <rect fill="#fff" height="100" width="100" />
    {Array.from({ length: 7 }, (_, index) => (
      <rect fill="#b22234" height={stripe} key={index} width="100" y={index * 2 * stripe} />
    ))}
    <rect fill="#3c3b6e" height={stripe * 7} width="60" />
    {[10, 27, 44].flatMap((y, row) =>
      (row === 1 ? [26, 44] : [17, 35, 53]).map((x) => (
        <polygon fill="#fff" key={`${x}-${y}`} points={star(x, y, 5.6)} />
      )))}
  </>
)

const flags: Record<HostingRegionKey, (corner: Corner) => ReactNode> = {
  eu: europe,
  uk: britain,
  us: america,
}

export const RegionFlag = ({ corner, region }: { corner: Corner; region: HostingRegionKey }) => (
  <svg aria-hidden="true" focusable="false" preserveAspectRatio="none" viewBox="0 0 100 100">
    {flags[region](corner)}
  </svg>
)
