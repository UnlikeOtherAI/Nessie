import { LocalLink } from '../i18n/paths'
import { DocsSearch } from './docs-search'
import { DOCS_SECTIONS, docsCopy, docsPages, docsSectionOf, englishPageCopy } from './registry'

// /docs, and docs.nessie.works: where the documentation starts. A search box
// over every docs page and article, then each sidebar section as a list of
// cards. Both read the page registry, so a new guide appears here, in the
// sidebar, the header and the footer the moment it is registered.

export const DocsHomePage = () => {
  const sections = docsCopy.sections
  return (
    <>
      <DocsSearch className="n-docs-search-home" />
      {DOCS_SECTIONS.map((section) => {
        const sectionPages = docsPages.filter((page) => docsSectionOf(page) === section)
        if (sectionPages.length === 0) return null
        return (
          <section aria-labelledby={`docs-${section}`} key={section}>
            <h2 id={`docs-${section}`}>{sections[section]}</h2>
            <ul className="n-docs-cards">
              {sectionPages.map((page) => {
                const copy = englishPageCopy(page)
                return (
                  <li key={page.path}>
                    <LocalLink className="n-docs-card" to={page.path}>
                      <strong>{copy.navLabel}</strong>
                      <span>{copy.summary}</span>
                    </LocalLink>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </>
  )
}
