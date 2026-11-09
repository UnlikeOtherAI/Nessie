import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'

import { fill, useCopy } from '../i18n/catalog'
import { useLocale } from '../i18n/locale-context'
import { LocalLink, localizePath } from '../i18n/paths'
import { searchIndex, type SearchIndex } from './docs-search-index'

// Search across every docs page and article, in the reader's language. The
// index is written at build time by `scripts/prerender.mjs` from the very
// pages it describes (`/docs-search/<language>.json`): each page's sections, with
// the anchor of the heading each starts at. It is fetched on first use, so a
// page that is only read never downloads it.

const indexes = new Map<string, Promise<SearchIndex>>()
const loadIndex = (code: string): Promise<SearchIndex> => {
  let index = indexes.get(code)
  if (!index) {
    index = fetch(`/docs-search/${code}.json`).then((response) => {
      if (!response.ok) throw new Error(`search index ${response.status}`)
      return response.json() as Promise<SearchIndex>
    })
    index.catch(() => indexes.delete(code))
    indexes.set(code, index)
  }
  return index
}

/** The docs search box: results as you type, arrow keys and Enter to go. */
export const DocsSearch = ({ autoFocus = false, className }: { autoFocus?: boolean; className?: string }) => {
  const copy = useCopy('common').docs.search
  const { code } = useLocale()
  const id = useId()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState<SearchIndex | null>(null)
  const [active, setActive] = useState(0)
  const navigate = useNavigate()
  const results = useMemo(() => (index ? searchIndex(index, query) : []), [index, query])

  const load = () => {
    if (!index) void loadIndex(code).then(setIndex).catch(() => undefined)
  }
  useEffect(() => {
    setIndex(null)
  }, [code])
  useEffect(() => {
    setActive(0)
  }, [query])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (results.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((current) => (current + step + results.length) % results.length)
    } else if (event.key === 'Enter') {
      const chosen = results[active]
      if (!chosen) return
      setQuery('')
      void navigate(localizePath(chosen.to, code))
    } else if (event.key === 'Escape') {
      setQuery('')
    }
  }

  const showing = query.trim().length > 0 && index !== null
  return (
    <div className={['n-docs-search', className ?? ''].filter(Boolean).join(' ')} role="search">
      <label className="n-docs-search-label" htmlFor={id}>{copy.label}</label>
      <input
        aria-activedescendant={showing && results[active] ? `${id}-${active}` : undefined}
        aria-controls={`${id}-results`}
        aria-expanded={showing}
        autoComplete="off"
        autoFocus={autoFocus}
        className="n-docs-search-input"
        id={id}
        onChange={(event) => setQuery(event.target.value)}
        onFocus={load}
        onKeyDown={onKeyDown}
        onPointerEnter={load}
        placeholder={copy.placeholder}
        role="combobox"
        spellCheck={false}
        type="search"
        value={query}
      />
      {showing ? (
        <ul className="n-docs-search-results" id={`${id}-results`} role="listbox">
          {results.length === 0 ? (
            <li className="n-docs-search-empty">{fill(copy.noResults, { query: query.trim() })}</li>
          ) : results.map((result, position) => (
            <li aria-selected={position === active} id={`${id}-${position}`} key={result.key} role="option">
              <LocalLink
                className={position === active ? 'n-docs-search-hit n-docs-search-hit-on' : 'n-docs-search-hit'}
                onClick={() => setQuery('')}
                to={result.to}
              >
                <span className="n-docs-search-where">
                  {result.title}{result.heading ? <> <span aria-hidden="true">›</span> {result.heading}</> : null}
                </span>
                <span className="n-docs-search-snippet">{result.snippet}</span>
              </LocalLink>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
