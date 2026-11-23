import { useNamespaces } from '../i18n/catalog'
import { DocsCard } from './docs-card'
import { DocsSearch } from './docs-search'
import { docsCategoryArt, docsCategoryCopy, docsDoorway, docsTree } from './docs-tree'

// /docs, and docs.nessie.works: where the documentation starts. A search box
// over every docs page and article, then one section per docs category with a
// card per page. A page that sits under another follows its parent and names
// it above its own title. Each section's id is where the header's category
// links land, and its drawing sits beside its heading (below it on a phone),
// the same drawing the header menu shows small. All of it reads the docs tree, so a new guide appears here, in
// the sidebar, the header and the footer the moment it is registered. A
// category whose guides begin somewhere outside the docs leads with that page.

export const DocsHomePage = () => {
  const get = useNamespaces(['common', 'pageMeta'])
  return (
    <>
      <DocsSearch className="n-docs-search-home" />
      {docsTree().map(({ category, nodes }) => {
        const copy = docsCategoryCopy(get, category)
        const doorway = docsDoorway(category)
        return (
          <section aria-labelledby={`docs-${category}`} key={category}>
            <div className="n-docs-category-head">
              <div>
                <h2 id={`docs-${category}`}>{copy.label}</h2>
                <p className="n-docs-category-summary">{copy.summary}</p>
              </div>
              <img
                alt=""
                className="n-docs-category-art"
                height={432}
                loading="lazy"
                src={docsCategoryArt(category, 'large')}
                width={768}
              />
            </div>
            <ul className="n-docs-cards">
              {doorway ? <DocsCard get={get} key={doorway.path} page={doorway} /> : null}
              {nodes.flatMap(({ children, page }) => [
                <DocsCard get={get} key={page.path} page={page} />,
                ...children.map((child) => <DocsCard get={get} key={child.path} page={child} parent={page} />),
              ])}
            </ul>
          </section>
        )
      })}
    </>
  )
}
