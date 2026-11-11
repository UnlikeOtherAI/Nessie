// The docs sidebar: the documentation as a tree. Each category folds open or
// shut; the one holding the page being read starts open, so the reader sees
// where they are and the rest stays one click away instead of one long list.
// A page that sits under another is drawn beneath it, indented.

import { faChevronRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'

import { useNamespaces } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { DocsSearch } from './docs-search'
import { docsCategoryCopy, docsTree } from './docs-tree'
import type { DocsCategory, Page } from './registry'

const TreeLink = ({ child, current, page }: { child?: boolean; current: Page; page: Page }) => {
  const get = useNamespaces(['common', 'pageMeta'])
  const here = page.path === current.path
  const classes = ['n-doc-side-link']
  if (child) classes.push('n-doc-side-link-child')
  if (here) classes.push('n-doc-side-link-on')
  return (
    <LocalLink aria-current={here ? 'page' : undefined} className={classes.join(' ')} to={page.path}>
      {page.copy(get).navLabel}
    </LocalLink>
  )
}

export const DocsSidebar = ({ page }: { page: Page }) => {
  // Only the reader's own choices are kept; everything else follows the page,
  // so moving to a guide in another category opens that category.
  const [toggled, setToggled] = useState<Partial<Record<DocsCategory, boolean>>>({})
  const isOpen = (category: DocsCategory) => toggled[category] ?? category === page.docsCategory
  const get = useNamespaces(['common', 'pageMeta'])
  const docs = get('pageMeta').docs
  return (
    <nav aria-label={docs.sidebar} className="n-doc-side">
      <LocalLink className="n-doc-side-home" to="/docs">{docs.sidebar}</LocalLink>
      <DocsSearch className="n-docs-search-side" />
      <ul className="n-doc-tree">
        {docsTree().map(({ category, nodes }) => {
          const open = isOpen(category)
          const listId = `n-doc-tree-${category}`
          return (
            <li className="n-doc-tree-category" key={category}>
              <button
                aria-controls={listId}
                aria-expanded={open}
                className="n-doc-tree-toggle"
                onClick={() => setToggled({ ...toggled, [category]: !open })}
                type="button"
              >
                <FontAwesomeIcon
                  className={open ? 'n-doc-tree-chevron n-doc-tree-chevron-open' : 'n-doc-tree-chevron'}
                  icon={faChevronRight}
                />
                {docsCategoryCopy(get, category).label}
              </button>
              <ul hidden={!open} id={listId}>
                {nodes.map(({ children, page: node }) => (
                  <li key={node.path}>
                    <TreeLink current={page} page={node} />
                    {children.length > 0 ? (
                      <ul className="n-doc-tree-children">
                        {children.map((child) => (
                          <li key={child.path}><TreeLink child current={page} page={child} /></li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ul>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
