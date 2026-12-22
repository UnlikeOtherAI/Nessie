// Below the downloads: the phone apps that are on the way, where to read how
// to use what was installed, what each version changed, and how to check a file.
import { faAndroid, faApple } from '@fortawesome/free-brands-svg-icons'
import { faArrowRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

import { selfHostHref } from '../../home/content'
import { fill, useCopy } from '../../i18n/catalog'
import { useLocale } from '../../i18n/locale-context'
import { LocalLink } from '../../i18n/paths'
import { isComputerPlatform } from './choices'
import { listOf, longDate, megabytes } from './format'
import { PRODUCTS, type DownloadsManifest, type Product, type ProductRelease } from './manifest'
import { productNames } from './products'

export const MobileApps = () => {
  const copy = useCopy('download')
  const apps = [
    { icon: faApple, name: copy.platforms.ios },
    { icon: faAndroid, name: copy.platforms.android },
  ]
  return (
    <section className="n-section n-section-tight n-dl-mobile" id="mobile">
      <div className="n-container n-dl-mobile-inner">
        <div>
          <h2>{copy.mobile.title}</h2>
          <p>{copy.mobile.text}</p>
        </div>
        <ul className="n-dl-mobile-apps">
          {apps.map((app) => (
            <li key={app.name}>
              <FontAwesomeIcon aria-hidden="true" icon={app.icon} />
              <strong>{app.name}</strong>
              <span className="n-dl-soon">{copy.comingSoon}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

const guideLinks = [
  { href: '/docs/executor-setup#connect-a-team', key: 'connect' },
  { href: '/docs/executors', key: 'computers' },
  { href: '/docs/local-models', key: 'models' },
  { href: '/docs/development', key: 'development' },
  { href: '/docs/folder-sync', key: 'folderSync' },
  { href: selfHostHref, key: 'hosting' },
] as const

export const Guides = () => {
  const copy = useCopy('download').guides
  return (
    <section className="n-section n-section-tight" id="guides">
      <div className="n-container">
        <h2 className="n-h2">{copy.title}</h2>
        <div className="n-dl-guides">
          {guideLinks.map(({ href, key }) => (
            <LocalLink className="n-dl-guide" key={key} to={href}>
              <strong>{copy.items[key].title} <FontAwesomeIcon aria-hidden="true" icon={faArrowRight} /></strong>
              <span>{copy.items[key].text}</span>
            </LocalLink>
          ))}
        </div>
      </div>
    </section>
  )
}

/** How many releases of each product are shown before the rest fold away. */
const RECENT = 2

const Release = ({ name, release }: { name: string; release: ProductRelease }) => {
  const copy = useCopy('download')
  const { tag } = useLocale()
  const platforms = release.platforms
    .map((platform) => (isComputerPlatform(platform) ? copy.platforms[platform] : platform))
  const date = longDate(release.publishedAt, tag)
  return (
    <article className="n-dl-release">
      <h4>{name} {release.version}</h4>
      <p>{platforms.length > 0 ? fill(copy.news.releasedFor, { date, platforms: listOf(platforms, tag) }) : date}</p>
      {/* Release notes are written once, in English. */}
      <ul lang="en">{release.notes.map((note) => <li key={note}>{note}</li>)}</ul>
    </article>
  )
}

export const WhatChanged = ({ manifest }: { manifest: DownloadsManifest }) => {
  const copy = useCopy('download').news
  // A version with nothing said about it repeats the buttons above, so only releases with notes are listed.
  const told = (product: Product) => (manifest[product]?.releases ?? []).filter((release) => release.notes.length > 0)
  const products = PRODUCTS.filter((product) => told(product).length > 0)
  if (products.length === 0) return null
  return (
    <section className="n-section n-section-tight n-dl-news" id="changes">
      <div className="n-container">
        <h2 className="n-h2">{copy.title}</h2>
        <div className="n-dl-news-grid">
          {products.map((product) => {
            const releases = told(product)
              .map((release) => <Release key={release.version} name={productNames[product]} release={release} />)
            return (
              <div key={product}>
                {releases.slice(0, RECENT)}
                {releases.length > RECENT && (
                  <details>
                    <summary>{copy.earlier}</summary>
                    {releases.slice(RECENT)}
                  </details>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}

/** How to trust a file: who signed each platform's builds, and every file's checksum. Nothing until a file exists. */
export const Verify = ({ manifest }: { manifest: DownloadsManifest }) => {
  const copy = useCopy('download').verify
  const { tag } = useLocale()
  const files = PRODUCTS.flatMap((product) => manifest[product]?.downloads ?? [])
  if (files.length === 0) return null
  const published = (platform: string) => files.some((file) => file.slot?.startsWith(platform))
  // Only the platforms with a file are spoken for.
  const signed = [published('windows') && copy.windows, published('mac') && copy.mac].filter(Boolean)
  return (
    <section className="n-section n-section-tight n-dl-verify" id="verify">
      <div className="n-container">
        <h2>{copy.title}</h2>
        <p>{[...signed, copy.checksum].join(' ')}</p>
        <details>
          <summary>{copy.show}</summary>
          <div className="n-dl-files">
            <table>
              <thead>
                <tr>
                  <th scope="col">{copy.file}</th>
                  <th scope="col">{copy.size}</th>
                  <th scope="col">{copy.sha256}</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => (
                  <tr key={file.url}>
                    <td><a download href={file.url}>{file.name}</a><span>{file.version}</span></td>
                    <td>{megabytes(file.size, tag)}</td>
                    <td><code>{file.sha256}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </section>
  )
}
