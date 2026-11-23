import { useNamespaces } from '../i18n/catalog'
import { DocsCard } from './docs-card'
import { DocsSearch } from './docs-search'
import { docsCategoryArt, docsCategoryCopy, docsDoorway, docsTree } from './docs-tree'

// /docs, and docs.nessie.works: where the documentation starts. A search box
// over every docs page and article, then one section per docs category with a
// card per page. A page that sits under another follows its parent and names
// it above its own title. Each section is tinted in its category's colour,
// with its scene across the top (docs-home.css); the header menu shows a
// close-up of the same scene. The section's id is where the header's category
// links land, so a reader arriving from the menu sees the scene too. All of it
// reads the docs tree, so a new guide appears here, in the sidebar, the header
// and the footer the moment it is registered. A category whose guides begin
// somewhere outside the docs leads with that page.

export const DocsHomePage = () => {
  const get = useNamespaces(['common', 'pageMeta'])
  return (
    <>
      <DocsSearch className="n-docs-search-home" />
      {docsTree().map(({ category, nodes }, index) => {
        const copy = docsCategoryCopy(get, category)
        const doorway = docsDoorway(category)
        return (
          <section
            aria-labelledby={`docs-${category}-title`}
            className={`n-docs-category n-docs-category-${category}`}
            id={`docs-${category}`}
            key={category}
          >
            <img
              alt=""
              className="n-docs-category-art"
              decoding="async"
              height={698}
              loading={index === 0 ? 'eager' : 'lazy'}
              sizes="(max-width: 808px) 100vw, 760px"
              src={docsCategoryArt(category, 'large')}
              srcSet={`${docsCategoryArt(category, 'medium')} 768w, ${docsCategoryArt(category, 'large')} 1536w`}
              width={1536}
            />
            <h2 id={`docs-${category}-title`}>{copy.label}</h2>
            <p className="n-docs-category-summary">{copy.summary}</p>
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
