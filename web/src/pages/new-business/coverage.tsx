// "What no sales team has the hours for", drawn: the same market twice, one
// dot per buyer. On the left the few dozen one salesperson can follow
// properly, as the section's sentence says; on the right, all of them. It is
// an illustration of that sentence, not a measurement, and says so.
import { useCopy } from '../../i18n/catalog'

const columns = 20
const rows = 9
const gap = 26
const radius = 8
/** "A few dozen": the buyers nearest the salesperson, a cluster in one corner of the market. */
const followed = 32

const dots = Array.from({ length: columns * rows }, (_, i) => ({ x: i % columns, y: Math.floor(i / columns) }))
const near = new Set(
  [...dots]
    .map((dot, i) => ({ i, d: (dot.x - 2.5) ** 2 + ((dot.y - 2.5) * 1.3) ** 2 }))
    .sort((a, b) => a.d - b.d)
    .slice(0, followed)
    .map(({ i }) => i),
)

/** Every dot of a set as one path of circles, so a chart is two elements rather than 180. */
const path = (keep: (i: number) => boolean) => dots
  .filter((_, i) => keep(i))
  .map(({ x, y }) => {
    const cx = gap / 2 + x * gap
    const cy = gap / 2 + y * gap
    return `M${cx - radius} ${cy}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0 ${-radius * 2} 0`
  })
  .join('')

const width = columns * gap
const height = rows * gap

const Market = ({ all, label }: { all: boolean; label: string }) => (
  <svg aria-label={label} className="n-nb-dots" role="img" viewBox={`0 0 ${width} ${height}`}>
    <path className="n-nb-dot-off" d={path((i) => !all && !near.has(i))} />
    <path className="n-nb-dot-on" d={path((i) => all || near.has(i))} />
  </svg>
)

export const Coverage = () => {
  const { chart } = useCopy('newBusiness').why
  return (
    <figure className="n-nb-coverage">
      <div className="n-nb-coverage-panels">
        <div className="n-nb-coverage-panel">
          <h3>{chart.person.title}</h3>
          <p>{chart.person.text}</p>
          <Market all={false} label={`${chart.person.title}: ${chart.person.text}`} />
        </div>
        <div className="n-nb-coverage-panel n-nb-coverage-agents">
          <h3>{chart.agents.title}</h3>
          <p>{chart.agents.text}</p>
          <Market all label={`${chart.agents.title}: ${chart.agents.text}`} />
        </div>
      </div>
      <figcaption>
        <span className="n-nb-key"><i aria-hidden="true" className="n-nb-swatch n-nb-swatch-on" />{chart.followed}</span>
        <span className="n-nb-key"><i aria-hidden="true" className="n-nb-swatch n-nb-swatch-off" />{chart.missed}</span>
        <span className="n-nb-coverage-note">{chart.note}</span>
      </figcaption>
    </figure>
  )
}
