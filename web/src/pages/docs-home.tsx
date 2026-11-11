import { LocalLink } from '../i18n/paths'
import { DocsSearch } from './docs-search'
import { docsCategoryCopy, docsTree } from './docs-tree'
import { englishPageCopy, type Page } from './registry'

// /docs, and docs.nessie.works: where the documentation starts. A search box
// over every docs page and article, then one section per docs category with a
// card per page. A page that sits under another follows its parent and names
// it above its own title. Each section's id is where the header's category
// links land. All of it reads the docs tree, so a new guide appears here, in
// the sidebar, the header and the footer the moment it is registered.

const Card = ({ page, parent }: { page: Page; parent?: Page }) => {
  const copy = englishPageCopy(page)
  return (
    <li>
      <LocalLink className="n-docs-card" to={page.path}>
        {parent ? <small className="n-docs-card-parent">{englishPageCopy(parent).navLabel}</small> : null}
        <strong>{copy.navLabel}</strong>
        <span>{copy.summary}</span>
      </LocalLink>
    </li>
  )
}

export const DocsHomePage = () => (
  <>
    <DocsSearch className="n-docs-search-home" />
    {docsTree().map(({ category, nodes }) => {
      const copy = docsCategoryCopy(category)
      return (
        <section aria-labelledby={`docs-${category}`} key={category}>
          <h2 id={`docs-${category}`}>{copy.label}</h2>
          <p className="n-docs-category-summary">{copy.summary}</p>
          <ul className="n-docs-cards">
            {nodes.flatMap(({ children, page }) => [
              <Card key={page.path} page={page} />,
              ...children.map((child) => <Card key={child.path} page={child} parent={page} />),
            ])}
          </ul>
        </section>
      )
    })}
  </>
)
