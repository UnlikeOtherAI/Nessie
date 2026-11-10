import { Footer } from '../home/closing'
import { CookieBar, Header } from '../home/header'
import { Wave } from '../home/wave'
import { useNamespaces } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { docsPages } from './docs-tree'

/**
 * A mistyped or retired URL lands here rather than on a blank bundle. It names
 * the pages that do exist, because the commonest reason to arrive is a link
 * that moved.
 */
export const NotFound = () => {
  const get = useNamespaces(['common'])
  const copy = get('common').notFound
  return (
    <>
      <Header />
      <main className="n-page">
        <div className="n-page-inner">
          <article className="n-prose">
            <h1>{copy.title}</h1>
            <p className="n-page-lede">{copy.lede}</p>
            <ul>
              <li><LocalLink to="/">{copy.home}</LocalLink></li>
              {docsPages().map((page) => (
                <li key={page.path}><LocalLink to={page.path}>{page.copy(get).navLabel}</LocalLink></li>
              ))}
            </ul>
          </article>
        </div>
      </main>
      <Wave bottom="#fff" top="var(--n-ink)" />
      <Footer />
      <CookieBar />
    </>
  )
}
