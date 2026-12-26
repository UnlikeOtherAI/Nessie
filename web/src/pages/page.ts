// What a page of nessie.works is: where it sits, where its words come from and
// what draws it. The pages themselves are listed in `registry.ts`.

import type { ComponentType } from 'react'

import type { Catalogs, CopyGetter, Namespace } from '../i18n/catalog'

/**
 * Which header menu a page hangs under. `none` keeps a page out of the top
 * nav entirely — the legal pages live in the footer, where people look for
 * them, and cluttering the main nav with them helps nobody. `industries`
 * pages are reached from the homepage grid and from each other.
 */
export type PageGroup = 'solutions' | 'industries' | 'resources' | 'why' | 'none'

/**
 * Where a `/docs/` page sits in the documentation: the tutorials first, then
 * one category per area a person works in, then running the organisation, then
 * installing and connecting Nessie (skills/product-docs/SKILL.md). The
 * header's Docs menu, the docs sidebar and the docs home all draw this one
 * tree (`docs-tree.ts`).
 */
export type DocsCategory =
  | 'tutorials' | 'chat' | 'agents' | 'projects' | 'documents' | 'clients' | 'finance' | 'computers'
  | 'admin' | 'connect'

/** The categories, in reading order. */
export const DOCS_CATEGORIES: readonly DocsCategory[] = [
  'tutorials', 'chat', 'agents', 'projects', 'documents', 'clients', 'finance', 'computers', 'admin', 'connect',
]

/** A page's words about itself, in the reader's language. */
export type PageCopy = {
  /** Rendered as the `<h1>` and the browser tab title. */
  title: string
  /** One sentence under the title, and the `<meta name="description">`. */
  summary: string
  /** Shown in the header menus, the docs sidebar and the footer. */
  navLabel: string
}

export type Page = {
  /**
   * The English URL path, always absolute and without a trailing slash. It
   * names the page in code; each language serves it at its own translated
   * address (`i18n/paths.tsx`).
   */
  path: string
  group: PageGroup
  /** A `/docs/` page's category; every docs page names one. */
  docsCategory?: DocsCategory
  /**
   * The docs page this one sits under, in the same category. One level only:
   * a parent never has a parent of its own.
   */
  docsParent?: string
  /** Catalogs the page reads beyond `common`, loaded before it renders. */
  namespaces: Namespace[]
  copy: (get: CopyGetter) => PageCopy
  /** A legal text: other languages say the English version is the one that applies. */
  legal?: boolean
  /**
   * A wide page owns its whole body, sections and all, including its `<h1>`;
   * the shell gives it the header, the footer and the tab title only.
   */
  wide?: boolean
  Component: ComponentType
}

/** A page whose title, summary and nav label live in `common.pages`. */
export const commonCopy = (key: keyof Catalogs['common']['pages']) =>
  (get: CopyGetter): PageCopy => get('common').pages[key]

/** Page metadata shared by navigation and search. */
export const pageMetaCopy = (key: keyof Catalogs['pageMeta']['pages']) =>
  (get: CopyGetter): PageCopy => get('pageMeta').pages[key]

/**
 * A `/docs/` guide whose catalog has the page's key. `docsParent` hangs it
 * under another guide of the same category; `namespaces` are catalogs it
 * reads beyond its own.
 */
export function docsGuide(
  path: `/docs/${string}`,
  key: Namespace & keyof Catalogs['pageMeta']['pages'],
  Component: ComponentType,
  docsCategory: DocsCategory,
  more: { docsParent?: `/docs/${string}`; namespaces?: Namespace[] } = {},
): Page {
  return {
    Component,
    copy: pageMetaCopy(key),
    docsCategory,
    group: 'resources',
    namespaces: [key, ...(more.namespaces ?? [])],
    path,
    ...(more.docsParent ? { docsParent: more.docsParent } : {}),
  }
}

/** An article in the Solutions menu, whose one catalog has the page's key. */
export function solutionArticle(path: string, key: Namespace & keyof Catalogs['pageMeta']['pages'], Component: ComponentType): Page {
  return { Component, copy: pageMetaCopy(key), group: 'solutions', namespaces: [key], path }
}
