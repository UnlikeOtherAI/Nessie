// The header's Docs menu: the documentation's categories, not every page.
//
// Twenty-odd pages in one dropdown ran off the bottom of the window. Now the
// panel lists the Overview and one row per category; a category's pages open
// beside it on hover or keyboard focus, with the pages that sit under another
// indented beneath it. A category row is itself a link, to its section of the
// docs home, and leads with a close-up of that section's scene. In the phone
// drawer the pages fold open under their category instead, from the chevron
// beside it.

import { faChevronDown, faChevronRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useLayoutEffect, useState, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'

import { fill, useNamespaces } from '../i18n/catalog'
import { useLocale } from '../i18n/locale-context'
import { LocalLink, localizePath } from '../i18n/paths'
import { docsCategoryArt, docsCategoryCopy, docsCategoryHref, docsHomePage, docsPages, docsTree } from '../pages/docs-tree'
import type { DocsCategory } from '../pages/registry'

/** Matches the stylesheet: at this width and below the nav is a stacked drawer, not floating panels. */
const DESKTOP = '(min-width: 901px)'
const EDGE = 16

/**
 * How far to slide an open panel sideways so it stays inside the window. A
 * wide panel hangs from its trigger, and near either edge of a narrow desktop
 * window it would otherwise be cut off.
 */
export const useInsideWindow = (panel: RefObject<HTMLDivElement | null>, active: boolean): number => {
  const [shift, setShift] = useState(0)
  useLayoutEffect(() => {
    if (!active) return undefined
    const measure = () => {
      const element = panel.current
      if (!element || !window.matchMedia(DESKTOP).matches) {
        setShift(0)
        return
      }
      const rect = element.getBoundingClientRect()
      setShift((current) => {
        const left = rect.left - current
        const right = rect.right - current
        let next = Math.min(0, window.innerWidth - EDGE - right)
        if (left + next < EDGE) next = EDGE - left
        return Math.round(next)
      })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [active, panel])
  return shift
}

const useCurrentCategory = (): DocsCategory | null => {
  const { pathname } = useLocation()
  const { code } = useLocale()
  return docsPages().find((page) => localizePath(page.path, code) === pathname)?.docsCategory ?? null
}

export const DocsMenuPanel = ({ onNavigate }: { onNavigate: () => void }) => {
  const current = useCurrentCategory()
  const first = docsTree()[0]?.category ?? null
  // Beside the list on a desktop: the category under the pointer or focus,
  // else the one being read, else the first.
  const [pointed, setPointed] = useState<DocsCategory | null>(null)
  const shown = pointed ?? current ?? first
  // In the phone drawer: the categories folded open, starting with the one being read.
  const [toggled, setToggled] = useState<Partial<Record<DocsCategory, boolean>>>({})
  const isExpanded = (category: DocsCategory) => toggled[category] ?? category === current
  const get = useNamespaces(['common', 'pageMeta'])
  const docs = get('pageMeta').docs
  const overview = docsHomePage().copy(get)

  return (
    <div className="n-docs-menu">
      <LocalLink className="n-nav-panel-item n-docs-menu-overview" onClick={onNavigate} to="/docs">
        <strong>{overview.navLabel}</strong>
        <span>{overview.summary}</span>
      </LocalLink>
      <ul className="n-docs-menu-categories">
        {docsTree().map(({ category, nodes }) => {
          const copy = docsCategoryCopy(get, category)
          const expanded = isExpanded(category)
          const classes = ['n-docs-menu-category']
          if (category === shown) classes.push('n-docs-menu-category-shown')
          if (expanded) classes.push('n-docs-menu-category-expanded')
          const listId = `n-docs-menu-${category}`
          return (
            <li
              className={classes.join(' ')}
              key={category}
              onFocus={() => setPointed(category)}
              onMouseEnter={() => setPointed(category)}
            >
              <div className="n-docs-menu-row">
                <LocalLink className="n-nav-panel-item n-docs-menu-category-link" onClick={onNavigate} to={docsCategoryHref(category)}>
                  <img
                    alt=""
                    className="n-docs-menu-art"
                    height={128}
                    loading="lazy"
                    src={docsCategoryArt(category, 'detail')}
                    width={128}
                  />
                  <strong>
                    {copy.label}
                    <FontAwesomeIcon className="n-docs-menu-arrow" icon={faChevronRight} />
                  </strong>
                  <span>{copy.summary}</span>
                </LocalLink>
                <button
                  aria-controls={listId}
                  aria-expanded={expanded}
                  aria-label={fill(docs.menu.expand, { category: copy.label })}
                  className="n-docs-menu-expand"
                  onClick={() => setToggled({ ...toggled, [category]: !expanded })}
                  type="button"
                >
                  <FontAwesomeIcon
                    className={expanded ? 'n-nav-chevron n-nav-chevron-up' : 'n-nav-chevron'}
                    icon={faChevronDown}
                  />
                </button>
              </div>
              <ul className="n-docs-menu-pages" id={listId}>
                {nodes.map(({ children, page }) => {
                  const words = page.copy(get)
                  return (
                    <li key={page.path}>
                      <LocalLink className="n-nav-panel-item" onClick={onNavigate} to={page.path}>
                        <strong>{words.navLabel}</strong>
                        <span>{words.summary}</span>
                      </LocalLink>
                      {children.length > 0 ? (
                        <ul className="n-docs-menu-children">
                          {children.map((child) => (
                            <li key={child.path}>
                              <LocalLink className="n-docs-menu-child" onClick={onNavigate} to={child.path}>
                                {child.copy(get).navLabel}
                              </LocalLink>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
