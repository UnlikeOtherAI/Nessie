// The frame every page other than the homepage sits in.
//
// One shell, so a documentation page cannot drift into looking like a
// different website: the same navy header, the same wave under it, the same
// footer and cookie bar as the homepage, with a column of prose in between.
// A page module supplies only its content; the title, the lede, the tab title
// and the sidebar all come from `registry.ts`.
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'

import { CookieBar, Header } from '../home/header'
import { Footer } from '../home/closing'
import { Wave } from '../home/wave'
import { fill, useCopy, useNamespaces } from '../i18n/catalog'
import { EnglishCopy, useLocale } from '../i18n/locale-context'
import { LocalLink, localizePath } from '../i18n/paths'
import { DocsSearch } from './docs-search'
import {
  DOCS_SECTIONS, docsCopy, docsPages, docsSectionOf, englishPageCopy, isEnglishOnlyPage, type Page, type PageCopy,
} from './registry'

/**
 * A page is a place, so its tab and its description are part of it. The
 * prerender writes both into each page's HTML; this keeps them right when the
 * reader moves between pages without a reload.
 */
const useDocumentTitle = (copy: PageCopy) => {
  const pageTitle = useCopy('common').meta.pageTitle
  useEffect(() => {
    const previousTitle = document.title
    document.title = fill(pageTitle, { title: copy.title })
    const meta = document.querySelector('meta[name="description"]')
    const previousDescription = meta?.getAttribute('content') ?? null
    meta?.setAttribute('content', copy.summary)
    return () => {
      document.title = previousTitle
      if (previousDescription !== null) meta?.setAttribute('content', previousDescription)
    }
  }, [copy.summary, copy.title, pageTitle])
}

/**
 * A heading written without an `id` still gets an anchor: its place among the
 * article's `h2`s and `h3`s, the same one the search index links to
 * (`scripts/prerender.mjs`). Assigned after hydration, so the markup the
 * server wrote and the markup React adopts never differ.
 */
export const fallbackHeadingId = (position: number) => `s-${position + 1}`

const useHeadingAnchors = (path: string) => {
  useEffect(() => {
    const headings = document.querySelectorAll<HTMLHeadingElement>('article.n-prose h2, article.n-prose h3')
    headings.forEach((heading, position) => {
      if (!heading.id) heading.id = fallbackHeadingId(position)
    })
  }, [path])
}

/** Router links need fragment scrolling too, including repeated clicks and Back. */
export const ScrollToLocation = () => {
  const { pathname, hash, key } = useLocation()
  useEffect(() => {
    // Let the destination mount and settle its responsive layout before scrolling.
    const frame = window.requestAnimationFrame(() => {
      let id = hash.slice(1)
      try { id = decodeURIComponent(id) } catch { /* Keep malformed fragments literal. */ }
      const target = id ? document.getElementById(id) : null
      if (target) target.scrollIntoView({ block: 'start' })
      else window.scrollTo({ top: 0, behavior: 'instant' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [pathname, hash, key])
  return null
}

const DocsSidebar = () => {
  const { pathname } = useLocation()
  const { code } = useLocale()
  const docs = docsCopy
  return (
    <nav aria-label={docs.sidebar} className="n-doc-side">
      <LocalLink className="n-doc-side-home" to="/docs">{docs.sidebar}</LocalLink>
      <DocsSearch className="n-docs-search-side" />
      {DOCS_SECTIONS.map((section) => {
        const sectionPages = docsPages.filter((page) => docsSectionOf(page) === section)
        if (sectionPages.length === 0) return null
        return (
          <div className="n-doc-side-section" key={section}>
            <span className="n-doc-side-title">{docs.sections[section]}</span>
            <ul>
              {sectionPages.map((page) => {
                const here = localizePath(page.path, code) === pathname
                return (
                  <li key={page.path}>
                    <LocalLink
                      aria-current={here ? 'page' : undefined}
                      className={here ? 'n-doc-side-link n-doc-side-link-on' : 'n-doc-side-link'}
                      to={page.path}
                    >
                      {englishPageCopy(page).navLabel}
                    </LocalLink>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </nav>
  )
}

/** Shown above a legal page in any language but English: the English text is the one that applies. */
const TranslationNotice = () => {
  const { tag } = useLocale()
  const notice = useCopy('common').legal.translationNotice
  return tag.startsWith('en') ? null : <p className="n-translation-notice">{notice}</p>
}

/**
 * An English-only page's body: its catalogs, and the demos and pictures inside
 * it, read in British English while the header and footer stay in the reader's
 * language.
 */
const EnglishBody = ({ page }: { page: Page }) => {
  useNamespaces(page.namespaces)
  const { Component } = page
  return <Component />
}

export const PageShell = ({ page }: { page: Page }) => {
  const english = isEnglishOnlyPage(page)
  const get = useNamespaces(english ? ['common'] : ['common', ...page.namespaces])
  const copy = page.copy(get)
  useDocumentTitle(copy)
  useHeadingAnchors(page.path)
  const { Component } = page
  const body = english ? <EnglishCopy><EnglishBody page={page} /></EnglishCopy> : <Component />
  // English words read left to right, under Arabic's header too.
  const language = english ? { dir: 'ltr' as const, lang: 'en-GB' } : {}
  const isDoc = page.path.startsWith('/docs/')
  return (
    <>
      <Header />
      {page.wide ? (
        <main className="n-page-wide" {...language}>
          {body}
        </main>
      ) : (
        <main className="n-page">
          <div className={isDoc ? 'n-page-inner n-page-inner-doc' : 'n-page-inner'} {...language}>
            {isDoc ? <DocsSidebar /> : null}
            <article className="n-prose">
              <h1>{copy.title}</h1>
              <p className="n-page-lede">{copy.summary}</p>
              {page.legal ? <TranslationNotice /> : null}
              {body}
            </article>
          </div>
        </main>
      )}
      <Wave bottom="#fff" top="var(--n-ink)" />
      <Footer />
      <CookieBar />
    </>
  )
}
