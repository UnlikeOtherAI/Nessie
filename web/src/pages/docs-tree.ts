// The documentation as a tree: categories, the pages in each, and the pages
// that sit under one of them. The header's Docs menu, the docs sidebar, the
// docs home, the footer and the not-found page all read it, so a page lands in
// every one of them the moment it is registered with a category.

import type { CopyGetter } from '../i18n/catalog'

import { DOCS_CATEGORIES, type DocsCategory, type Page } from './page'
import { pages } from './registry'

/** A top-level docs page and the pages that sit under it, in registry order. */
export type DocsNode = { children: Page[]; page: Page }

export type DocsBranch = { category: DocsCategory; nodes: DocsNode[] }

const isDocsPage = (page: Page): boolean => page.path.startsWith('/docs/')

// Built on first use, not at import: page modules draw the header, the header
// reads this tree, and the registry imports those page modules.
let built: { home: Page; pages: Page[]; tree: DocsBranch[] } | null = null

const build = () => {
  if (built) return built
  const tree = DOCS_CATEGORIES.map((category) => {
    const inCategory = pages.filter((page) => isDocsPage(page) && page.docsCategory === category)
    return {
      category,
      nodes: inCategory
        .filter((page) => !page.docsParent)
        .map((page) => ({ children: inCategory.filter((child) => child.docsParent === page.path), page })),
    }
  }).filter((branch) => branch.nodes.length > 0)
  const home = pages.find((page) => page.path === '/docs')
  if (!home) throw new Error('The docs have no home page')
  built = {
    home,
    pages: tree.flatMap((branch) => branch.nodes.flatMap((node) => [node.page, ...node.children])),
    tree,
  }
  return built
}

/** The categories in reading order, each with its pages and the pages under them. */
export const docsTree = (): DocsBranch[] => build().tree

/** Every docs page in reading order: category by category, each parent before its children. */
export const docsPages = (): Page[] => build().pages

/** `/docs`, where the documentation starts: the Overview. */
export const docsHomePage = (): Page => build().home

/** A category's name and one-line summary, in the reader's language. */
export const docsCategoryCopy = (get: CopyGetter, category: DocsCategory) =>
  get('pageMeta').docs.categories[category]

/**
 * A page outside the docs that a category's section on the docs home leads
 * with. The Computers guides all begin with installing an app, and the
 * download page is where that is done.
 */
const DOORWAYS: Partial<Record<DocsCategory, string>> = { computers: '/download' }

export const docsDoorway = (category: DocsCategory): Page | null =>
  pages.find((page) => page.path === DOORWAYS[category]) ?? null

/** The docs home's section for a category, so a category is a place a link can land. */
export const docsCategoryHref = (category: DocsCategory) => `/docs#docs-${category}`

/**
 * A category's scene, from `web/public/media/docs/`: `large` (1536×698) and
 * `medium` (768×349) across the top of its section on the docs home, and
 * `detail` (128×128), a close-up cut from the same scene, beside its row in
 * the header's Docs menu.
 */
export const docsCategoryArt = (category: DocsCategory, size: 'large' | 'medium' | 'detail') =>
  `/media/docs/${category}${size === 'large' ? '' : `-${size}`}.webp`

