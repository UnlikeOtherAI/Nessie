// "Based in the EU": a quarter disc in the far corner under the header, the
// region's flag at its centre, shown only to visitors the region serves. It
// grows into a disc whose words follow its edge and say what the region means
// for them. Hover opens it for a mouse, a tap or Enter for everyone else;
// leaving, Escape or a press outside closes it.
import { faArrowRight, faCheck, faXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { useCopy } from '../i18n/catalog'
import { useLocale } from '../i18n/locale-context'
import { LocalLink } from '../i18n/paths'
import { Rich } from '../i18n/rich'
import { visitorRegion } from '../i18n/visitor-region'
import { hostingRegionFor, type HostingRegion } from './hosting-regions'
import { RegionFlag } from './region-flags'

/**
 * Nothing is drawn until the lookup answers, and nothing at all for a visitor
 * no region serves: the prerendered page cannot know where its reader is.
 */
export function RegionBadge({ apiOrigin }: { apiOrigin: string }) {
  const [region, setRegion] = useState<HostingRegion | null>(null)
  useEffect(() => {
    let current = true
    void visitorRegion(apiOrigin).then((visitor) => { if (current) setRegion(hostingRegionFor(visitor)) })
    return () => { current = false }
  }, [apiOrigin])
  return region ? <RegionBadgeBody region={region} /> : null
}

// The words may run to this share of the disc's radius: lower than that the
// lines the edge leaves are too short to read.
const DEPTH = 0.74

export function RegionBadgeBody({ region }: { region: HostingRegion }) {
  const copy = useCopy('hero').region
  const pages = useCopy('common').pages
  const { dir } = useLocale()
  const words = copy.regions[region.key]
  const [open, setOpen] = useState(false)
  const holder = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const hovering = useRef(false)
  const panelId = useId()

  // The words wrap to the disc's edge, so how far they run depends on its
  // radius: grow it until they end inside, whatever the language and width.
  useLayoutEffect(() => {
    const root = holder.current
    const last = text.current?.lastElementChild
    if (!root || !(last instanceof HTMLElement)) return undefined
    const fit = () => {
      for (let radius = 320; radius <= 1600; radius += 16) {
        root.style.setProperty('--n-region-r', `${radius}px`)
        if (last.offsetTop + last.offsetHeight <= radius * DEPTH) break
      }
    }
    fit()
    // The site's own type arrives after the first paint and sets differently.
    void document.fonts.ready.then(fit)
    const observer = new ResizeObserver(fit)
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const away = (event: Event) => {
      if (!holder.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  // Only a mouse hovers: a finger's tap arrives as a click and toggles.
  const hover = (inside: boolean) => (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    hovering.current = inside
    setOpen(inside)
  }

  return (
    <div
      className={open ? 'n-region n-region-open' : 'n-region'}
      // Focus moving on to the rest of the page closes it; a press on its own
      // words, which takes focus nowhere, does not.
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onPointerLeave={hover(false)}
      ref={holder}
    >
      {/* Before the words, so Tab moves from the badge into them. */}
      <button
        aria-controls={panelId}
        aria-expanded={open}
        className="n-region-trigger"
        // A click while the mouse is already over it keeps the disc open.
        onClick={() => setOpen(hovering.current || !open)}
        onPointerEnter={hover(true)}
        ref={trigger}
        type="button"
      >
        <span className="n-region-label">
          {words.label}
          <FontAwesomeIcon aria-hidden="true" className="n-region-close" icon={faXmark} />
        </span>
        <span className="n-region-flag">
          <RegionFlag corner={dir === 'rtl' ? 'left' : 'right'} region={region.key} />
        </span>
      </button>
      <div className="n-region-panel" id={panelId}>
        <div className="n-region-text" ref={text}>
          {/* Two floats give the words their shape: the flag's corner and the disc's edge. */}
          <span aria-hidden="true" className="n-region-core" />
          <span aria-hidden="true" className="n-region-arc" />
          <p className="n-region-title">{copy.title}</p>
          {words.points.map((point) => (
            <p className="n-region-point" key={point}>
              <FontAwesomeIcon aria-hidden="true" icon={faCheck} />
              <Rich text={point} />
            </p>
          ))}
          {region.more && (
            <p className="n-region-more">
              <LocalLink to={region.more}>
                {pages.eu.navLabel}
                <FontAwesomeIcon aria-hidden="true" icon={faArrowRight} />
              </LocalLink>
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
