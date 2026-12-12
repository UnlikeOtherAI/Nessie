// The language menu in the header: a flag that opens a searchable list.
//
// Forty-odd languages are too many to scan, so the list opens with the
// cursor in a search box that matches a language by its own name, its
// English name, its name in the language being read, or its code — with
// accents ignored, so "cestina" finds Čeština. Choosing one loads the same
// page in that language; it is a different document, with its own `lang`,
// so it is a full page load rather than a router transition.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useLocation } from 'react-router-dom'

import { fill, useCopy } from './catalog'
import { LANGUAGE_QUERY_KEY, rememberChosenLocale } from './choice'
import { useCanonicalPath, useLocale } from './locale-context'
import type { Locale } from './locales'
import { samePageIn } from './paths'
import { useSiteLocales } from '../site-context'

const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** The language's name in the language the reader is using, where the browser can say it. */
const nameIn = (readerTag: string) => {
  try {
    const names = new Intl.DisplayNames([readerTag], { type: 'language' })
    return (locale: Locale) => names.of(locale.tag) ?? locale.english
  } catch {
    return (locale: Locale) => locale.english
  }
}

const collator = new Intl.Collator('en', { sensitivity: 'base' })

export const LanguagePicker = () => {
  const current = useLocale()
  const copy = useCopy('common').language
  const canonical = useCanonicalPath()
  const { hash, search: queryString } = useLocation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const holder = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const listId = useId()

  const offered = useSiteLocales()
  const alphabetical = useMemo(() => [...offered].sort((a, b) => collator.compare(a.name, b.name)), [offered])
  const localName = useMemo(() => nameIn(current.tag), [current.tag])
  const matches = useMemo(() => {
    const needle = fold(query.trim())
    if (!needle) return alphabetical
    return alphabetical.filter((locale) =>
      [locale.name, locale.english, localName(locale), locale.code].some((name) => fold(name).includes(needle)))
  }, [alphabetical, localName, query])

  useEffect(() => {
    if (!open) return undefined
    search.current?.focus()
    const away = (event: MouseEvent) => {
      if (!holder.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])

  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, matches])

  const choose = (locale: Locale) => {
    setOpen(false)
    const persisted = rememberChosenLocale(locale.code)
    if (locale.code === current.code && persisted && !new URLSearchParams(queryString).has(LANGUAGE_QUERY_KEY)) return
    let search = queryString
    if (!persisted || new URLSearchParams(search).has(LANGUAGE_QUERY_KEY)) {
      const params = new URLSearchParams(search)
      params.delete(LANGUAGE_QUERY_KEY)
      if (!persisted) params.set(LANGUAGE_QUERY_KEY, locale.code)
      search = params.size ? `?${params}` : ''
    }
    window.location.assign(samePageIn(canonical, hash, locale.code, search))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((index) => (matches.length ? (index + step + matches.length) % matches.length : 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const locale = matches[active]
      if (locale) choose(locale)
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className="n-lang" ref={holder}>
      <button
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={fill(copy.button, { language: current.name })}
        className="n-lang-trigger"
        onClick={() => {
          setQuery('')
          setActive(Math.max(0, alphabetical.findIndex((locale) => locale.code === current.code)))
          setOpen(!open)
        }}
        type="button"
      >
        <span aria-hidden="true" className="n-flag">{current.flag}</span>
      </button>
      {open ? (
        <div className="n-lang-panel">
          <input
            aria-activedescendant={matches[active] ? `${listId}-${matches[active].code}` : undefined}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded="true"
            aria-label={copy.search}
            className="n-lang-search"
            onChange={(event) => { setQuery(event.target.value); setActive(0) }}
            onKeyDown={onKeyDown}
            placeholder={copy.search}
            ref={search}
            role="combobox"
            type="search"
            value={query}
          />
          <ul aria-label={copy.list} className="n-lang-list" dir="ltr" id={listId} ref={list} role="listbox">
            {matches.map((locale, index) => (
              <li
                aria-selected={locale.code === current.code}
                className="n-lang-option"
                data-active={index === active}
                id={`${listId}-${locale.code}`}
                key={locale.code}
                lang={locale.tag}
                onClick={() => choose(locale)}
                onMouseMove={() => setActive(index)}
                role="option"
              >
                <span aria-hidden="true" className="n-flag">{locale.flag}</span>
                <span className="n-lang-name" dir={locale.dir}>{locale.name}</span>
                {localName(locale) !== locale.name ? (
                  <span className="n-lang-local" dir={current.dir} lang={current.tag}>{localName(locale)}</span>
                ) : null}
              </li>
            ))}
            {matches.length ? null : <li className="n-lang-empty">{copy.noMatch}</li>}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
