// A page as a card: its name and one line on what it is, both from the page
// registry. The docs home lists every guide this way, and a guide draws a
// single one in its own text to lead to a page it depends on: the download
// page, from every guide that begins with installing something.
import { downloadUrl } from '../home/content'
import { useNamespaces, type CopyGetter } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import type { Page } from './page'
import { pages } from './registry'

export const DocsCard = ({ get, page, parent }: { get: CopyGetter; page: Page; parent?: Page }) => {
  const copy = page.copy(get)
  return (
    <li>
      <LocalLink className="n-docs-card" to={page.path}>
        {parent ? <small className="n-docs-card-parent">{parent.copy(get).navLabel}</small> : null}
        <strong>{copy.navLabel}</strong>
        <span>{copy.summary}</span>
      </LocalLink>
    </li>
  )
}

/** The page at an English path. Looked up when drawn: the registry imports the pages that draw this. */
export const pageAt = (path: string): Page => {
  const page = pages.find((entry) => entry.path === path)
  if (!page) throw new Error(`No page is registered at ${path}`)
  return page
}

/** One page's card on its own, inside a guide's text. */
const PageCard = ({ path }: { path: string }) => {
  const get = useNamespaces(['common', 'pageMeta'])
  return (
    <ul className="n-docs-cards n-docs-cards-single">
      <DocsCard get={get} page={pageAt(path)} />
    </ul>
  )
}

/** Where the apps are downloaded: every file for every platform, with its version and checksum. */
export const DownloadCard = () => <PageCard path={downloadUrl} />
