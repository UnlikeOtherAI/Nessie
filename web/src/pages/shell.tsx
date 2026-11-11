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
import { useLocale } from '../i18n/locale-context'
import { DocsSidebar } from './docs-sidebar'
import type { Page, PageCopy } from './registry'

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

/** Shown above a legal page in any language but English: the English text is the one that applies. */
const TranslationNotice = () => {
  const { tag } = useLocale()
  const notice = useCopy('common').legal.translationNotice
  return tag.startsWith('en') ? null : <p className="n-translation-notice">{notice}</p>
}

export const PageShell = ({ page }: { page: Page }) => {
  const get = useNamespaces(['common', 'pageMeta', ...page.namespaces])
  const copy = page.copy(get)
  useDocumentTitle(copy)
  useHeadingAnchors(page.path)
  const { Component } = page
  const isDoc = page.path.startsWith('/docs/')
  return (
    <>
      <Header />
      {page.wide ? (
        <main className="n-page-wide">
          <Component />
        </main>
      ) : (
        <main className="n-page">
          <div className={isDoc ? 'n-page-inner n-page-inner-doc' : 'n-page-inner'}>
            {isDoc ? <DocsSidebar page={page} /> : null}
            <article className="n-prose">
              <h1>{copy.title}</h1>
              <p className="n-page-lede">{copy.summary}</p>
              {page.legal ? <TranslationNotice /> : null}
              <Component />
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
