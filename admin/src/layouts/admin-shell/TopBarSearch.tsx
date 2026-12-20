import { usePopoverOutsidePress } from '../../components/overlays/usePopoverOutsidePress'
import { OVERLAY_LAYER } from '../../navigation/overlay'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'

import { useTranslation } from 'react-i18next'

import type { EntitySearchHit } from '@nessie/schemas'

import type { SearchHitGroup } from '../../components/features/search/search-groups'
import { useCurrentOrganization } from '../../facades/organization/hooks'
import {
  LOCAL_SEARCH_KINDS,
  useEntitySearch,
  usePersistedGlobalSearchMode,
} from '../../facades/search/hooks'
import { isStaleBuildError, reloadForStaleBuild } from '../../lib/build-freshness'
import { activeTeam } from '../../lib/teams'
import { useAuthSession } from '../../providers/AuthSessionProvider'

const SearchGlyph = () => (
  <svg fill="none" height="16" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" width="16">
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" strokeLinecap="round" />
  </svg>
)

// What search shows once it is used (how a hit is described, the list of
// hits, the Text/Semantic toggle) stays out of the first download and is asked
// for once, when a person reaches for the field
// (docs/standards/admin/first-load.md). It is held as a module rather than
// drawn through `lazy`: the field's keyboard cursor walks the same items the
// list draws, and the field itself must never wait on a download.
const importResultsSurface = () => import('../../components/features/search/top-bar-search-surface')
type ResultsSurface = Awaited<ReturnType<typeof importResultsSurface>>

let loadedSurface: ResultsSurface | null = null
let surfaceRequest: Promise<ResultsSurface> | undefined

/** One request for every field. A failed one is forgotten, so the next reach asks again. */
const loadResultsSurface = (): Promise<ResultsSurface> => {
  surfaceRequest ??= importResultsSurface().then(
    (surface) => {
      loadedSurface = surface
      return surface
    },
    (error: unknown) => {
      surfaceRequest = undefined
      throw error
    },
  )
  return surfaceRequest
}

const useResultsSurface = () => {
  const [surface, setSurface] = useState(loadedSurface)
  // `using`: the person is in the field. A file a deploy removed then means
  // this tab is a build behind, and it goes to the current one as a lazy
  // screen does; a pointer passing over the field never reloads the page.
  const load = useCallback((using: boolean) => {
    loadResultsSurface().then(setSurface, (error: unknown) => {
      if (using && isStaleBuildError(error)) reloadForStaleBuild()
    })
  }, [])
  return { load, surface }
}

type TopBarSearchProps = {
  autoFocus?: boolean
  onDismiss?: () => void
  variant?: 'topbar' | 'overlay'
}

/** Global grouped autocomplete, with one keyboard cursor across every section. */
export const TopBarSearch = ({
  autoFocus = false,
  onDismiss,
  variant = 'topbar',
}: TopBarSearchProps) => {
  const { t: shellT } = useTranslation('shell')
  const navigate = useOpenRoute()
  const { me } = useAuthSession()
  const location = useLocation()
  const { data: organization } = useCurrentOrganization()
  const searchScopeName = activeTeam(me)?.label.trim() || organization?.name?.trim() || ''
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  // The overlay's mode stays a device preference rather than a `useTabParam`
  // host: it floats over the current route, so `?mode=` belongs only to /search.
  const [mode, setMode] = usePersistedGlobalSearchMode()
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const routeKey = `${location.pathname}${location.search}${location.hash}`
  const lastRouteRef = useRef(routeKey)
  const listboxId = useId()
  const { load, surface } = useResultsSurface()

  useEffect(() => {
    if (lastRouteRef.current === routeKey) return
    lastRouteRef.current = routeKey
    setOpen(false)
  }, [routeKey])

  const results = useEntitySearch(query, mode, { kinds: LOCAL_SEARCH_KINDS, perKind: 4 })
  const active = query.trim().length >= 2
  // What is typed before the surface arrives is kept here and searched for
  // already; its hits are listed the moment there is something to list them.
  const groups = useMemo<SearchHitGroup[]>(
    () => active && surface ? surface.groupSearchHits(results.hits, { perKind: 4 }) : [],
    [active, results.hits, surface],
  )
  const items = useMemo(() => groups.flatMap((group) => group.hits), [groups])

  useEffect(() => {
    setActiveIndex((current) => (current >= items.length ? 0 : current))
  }, [items.length])

  useEffect(() => {
    if (!autoFocus) return undefined
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(focusTimer)
  }, [autoFocus])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        inputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const closeDropdown = useCallback(() => setOpen(false), [])
  usePopoverOutsidePress({ active: open, anchorRef: inputRef, panelRef: containerRef,
    layer: OVERLAY_LAYER.popover, onClose: closeDropdown })

  const close = () => {
    setOpen(false)
    setQuery('')
    inputRef.current?.blur()
    onDismiss?.()
  }

  const fullSearchHref = () =>
    `/search?query=${encodeURIComponent(query.trim())}&mode=${mode}`

  const openItem = (item: EntitySearchHit) => {
    navigate(item.card.destination ?? fullSearchHref())
    close()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      close()
      return
    }
    if (!open || items.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((current) => (current + 1) % items.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((current) => (current - 1 + items.length) % items.length)
    } else if (event.key === 'Enter') {
      const item = items[activeIndex]
      if (item) {
        event.preventDefault()
        openItem(item)
      }
    }
  }

  const showDropdown = open && active && surface !== null

  return (
    <div
      className={[
        'admin-topbar-search',
        variant === 'overlay' ? 'admin-topbar-search--overlay' : '',
      ].filter(Boolean).join(' ')}
      onBlur={(event) => {
        const next = event.relatedTarget
        if (
          next instanceof HTMLElement
          && !containerRef.current?.contains(next)
          && !next.closest('.tabbar-menu')
        ) {
          setOpen(false)
        }
      }}
      onPointerEnter={() => load(false)}
      ref={containerRef}
    >
      <div className="admin-topbar-search-field">
        <span className="admin-topbar-search-icon"><SearchGlyph /></span>
        <input
          aria-activedescendant={
            showDropdown && items.length > 0 ? `${listboxId}-option-${activeIndex}` : undefined
          }
          aria-autocomplete="list"
          aria-controls={showDropdown ? listboxId : undefined}
          aria-expanded={showDropdown}
          aria-label={shellT('navigation.search')}
          className="admin-topbar-search-input"
          maxLength={200}
          onChange={(event) => {
            load(true)
            setQuery(event.target.value)
            setOpen(true)
          }}
          onClick={() => setOpen(true)}
          onFocus={() => {
            load(true)
            setOpen(true)
          }}
          onKeyDown={onKeyDown}
          placeholder={searchScopeName
            ? shellT('search.placeholderNamed', { name: searchScopeName })
            : shellT('navigation.search')}
          ref={inputRef}
          role="combobox"
          type="search"
          value={query}
        />
      </div>
      {/* The toggle mounts only while search is open so any collapsed mode
          popover unmounts cleanly on result navigation, Escape, or blur. */}
      <div
        className={['admin-topbar-search-toggle', open && surface ? 'is-open' : '']
          .filter(Boolean)
          .join(' ')}
      >
        {open && surface ? <surface.SearchModeToggle compact mode={mode} onChange={setMode} /> : null}
      </div>

      {showDropdown ? (
        <surface.TopBarSearchResults
          activeIndex={activeIndex}
          groups={groups}
          id={listboxId}
          mode={mode}
          onActivate={setActiveIndex}
          onOpen={openItem}
          onSeeAll={() => {
            navigate(fullSearchHref())
            close()
          }}
          results={results}
        />
      ) : null}
    </div>
  )
}
