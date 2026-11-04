// Every page has its address in the language it is written in: the Czech
// sales page is `/cs/prodej`, the Japanese one `/ja/営業`. Code names a page
// by its English path, the one British English serves at the root, and each
// language's `routes.json` maps every English path segment to its own.
//
// All languages' segment maps are bundled — together they are small — because
// the language picker has to know where the same page lives in every one.

import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { useLocale } from './locale-context'
import { DEFAULT_LOCALE, localePrefix, type LocaleCode } from './locales'

export type SegmentMaps = Record<string, Record<string, string>>

// Filled by `sources.ts`; keys are `./locales/<code>/routes.json`.
let segmentMaps: SegmentMaps = {}

export const registerRouteSegments = (maps: SegmentMaps) => {
  segmentMaps = maps
}

const segmentsFor = (locale: LocaleCode): Record<string, string> =>
  segmentMaps[`./locales/${locale}/routes.json`] ?? {}

const splitHash = (path: string): [string, string] => {
  const index = path.indexOf('#')
  return index === -1 ? [path, ''] : [path.slice(0, index), path.slice(index)]
}

/**
 * `/docs/installation` as the given language writes it. A homepage anchor
 * (`#pricing`) becomes that language's homepage with the anchor, so it works
 * from any page. Section ids are never translated.
 */
export const localizePath = (path: string, locale: LocaleCode): string => {
  const [pathname, hash] = splitHash(path.startsWith('#') ? `/${path}` : path)
  const segments = segmentsFor(locale)
  const localized = pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => (locale === DEFAULT_LOCALE ? segment : segments[segment] ?? segment))
  const joined = `${localePrefix(locale)}/${localized.join('/')}`
  const clean = joined.length > 1 && joined.endsWith('/') ? joined.slice(0, -1) : joined
  return `${clean}${hash}`
}

/** The same page in another language, preserving its query and section. */
export const samePageIn = (canonical: string | null, hash: string, locale: LocaleCode, search = '') =>
  `${localizePath(canonical ?? '/', locale)}${search}${canonical ? hash : ''}`

const isExternal = (href: string) => /^(https?:|mailto:|tel:)/.test(href)

/** An internal path in the reader's language; anything external is left alone. */
export const useLocalHref = () => {
  const { code } = useLocale()
  return (href: string) => (isExternal(href) ? href : localizePath(href, code))
}

/**
 * The one link for anything on this site. An English path or a homepage
 * anchor goes through the router in the reader's language; an external
 * address stays a plain anchor.
 */
export const LocalLink = ({ children, className, newTab = false, onClick, to, ...rest }: {
  children: ReactNode
  className?: string
  /** External links only: opens in a new tab without a referrer. */
  newTab?: boolean
  onClick?: () => void
  to: string
  'aria-current'?: 'page'
}) => {
  const { code } = useLocale()
  if (isExternal(to)) {
    return (
      <a className={className} href={to} onClick={onClick} {...(newTab ? { rel: 'noreferrer', target: '_blank' } : {})} {...rest}>
        {children}
      </a>
    )
  }
  return <Link className={className} onClick={onClick} to={localizePath(to, code)} {...rest}>{children}</Link>
}
