// The two things there are to download, side by side: the Nessie app a
// person works in, and Nessie Computer, which lets agents work on a machine.
// Each lists its platforms, the visitor's own first, with a button only where
// a file is published.
import { faArrowRight, faDownload } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ReactNode } from 'react'

import { signInUrl } from '../../home/content'
import { fill, useCopy } from '../../i18n/catalog'
import { useLocale } from '../../i18n/locale-context'
import { LocalLink } from '../../i18n/paths'
import { choicesFor, COMPUTER_PLATFORMS, isComputerPlatform, type Choice, type ComputerPlatform } from './choices'
import { megabytes } from './format'
import { DownloadLink, linuxGuidePath, platformIcons } from './hero'
import { fileFor, type DownloadsManifest, type Loaded, type Product } from './manifest'
import type { Visitor } from './use-downloads'

/** The product names are names, the same in every language. */
export const productNames: Record<Product, string> = { computer: 'Nessie Computer', desktop: 'Nessie' }

const productIcons: Record<Product, string> = {
  computer: '/media/download/nessie-computer.png',
  desktop: '/media/download/nessie.png',
}

/** The visitor's own platform first, the rest in their usual order. */
const ordered = (platforms: ComputerPlatform[], mine: ComputerPlatform | null) =>
  [...platforms].sort((left, right) => Number(right === mine) - Number(left === mine))

const Row = ({ actions, mine, note, platform }: {
  actions: ReactNode
  mine: boolean
  note: ReactNode
  platform: ComputerPlatform
}) => {
  const names = useCopy('download').platforms
  return (
    <li className={mine ? 'n-dl-row n-dl-row-mine' : 'n-dl-row'}>
      <FontAwesomeIcon aria-hidden="true" className="n-dl-row-icon" icon={platformIcons[platform]} />
      <div className="n-dl-row-what">
        <strong>{names[platform]}</strong>
        {note ? <span>{note}</span> : null}
      </div>
      <div className="n-dl-row-actions">{actions}</div>
    </li>
  )
}

const ChoiceButtons = ({ choices, mine }: { choices: Choice[]; mine: boolean }) => {
  const copy = useCopy('download')
  const words = { appleSilicon: copy.arch.appleSilicon, download: copy.download, intel: copy.arch.intel }
  return (
    <>
      {choices.map(({ file, label }, position) => (
        <DownloadLink
          className={mine && position === 0 ? 'n-btn n-dl-btn' : 'n-btn n-btn-ghost n-dl-btn'}
          file={file}
          icon={faDownload}
          key={file.name}
        >
          {/* One file is simply "Download"; the row says which processor it is for. */}
          {choices.length === 1 ? copy.download : label in words ? words[label as keyof typeof words] : label}
        </DownloadLink>
      ))}
    </>
  )
}

/** What a row says under the platform's name: the processor when there is only one build, then the version. */
const useRowNote = () => {
  const copy = useCopy('download')
  const { tag } = useLocale()
  return (choices: Choice[]) => {
    const [first] = choices
    if (!first) return null
    const { size, version } = first.file
    const processor = choices.length === 1 && first.label === 'appleSilicon' ? `${copy.arch.appleSilicon} · ` : ''
    return `${processor}${fill(copy.rowMeta, { size: megabytes(size, tag), version })}`
  }
}

type CardProps = {
  /** The top of the page already sends this visitor to Nessie in the browser. */
  browserInHero: boolean
  loaded: Loaded
  visitor: Visitor
}

/** A row's right-hand side: buttons when files are published, and otherwise why there are none. */
const useActions = (loaded: Loaded) => {
  const copy = useCopy('download')
  return (choices: Choice[], mine: boolean, quiet = false) => {
    if (choices.length > 0) return <ChoiceButtons choices={choices} mine={mine} />
    if (loaded.status === 'loading') return <span aria-hidden="true" className="n-dl-skeleton" />
    return loaded.status === 'ready' && !quiet ? <span className="n-dl-soon">{copy.comingSoon}</span> : null
  }
}

const manifestOf = (loaded: Loaded): DownloadsManifest | null => (loaded.status === 'ready' ? loaded.manifest : null)

const ProductCard = ({ children, footer, product, tag, text }: {
  children: ReactNode
  footer?: ReactNode
  product: Product
  tag: string
  text: string
}) => (
  <article className="n-dl-card" id={product}>
    <header className="n-dl-card-head">
      <img alt="" height={56} src={productIcons[product]} width={56} />
      <div>
        <h2>{productNames[product]}</h2>
        <p>{tag}</p>
      </div>
    </header>
    <p className="n-dl-card-text">{text}</p>
    <ul className="n-dl-rows">{children}</ul>
    {footer}
  </article>
)

const DesktopCard = ({ browserInHero, loaded, visitor }: CardProps) => {
  const copy = useCopy('download')
  const actions = useActions(loaded)
  const note = useRowNote()
  const manifest = manifestOf(loaded)
  const mine = isComputerPlatform(visitor.platform) ? visitor.platform : null
  const msi = fileFor(manifest, 'desktop', 'windows-x64-msi')
  // Linux has a row only once a Linux build is published; the app is made for Mac and Windows.
  const platforms = COMPUTER_PLATFORMS.filter((platform) =>
    platform !== 'linux' || choicesFor(manifest, 'desktop', 'linux').length > 0)
  return (
    <ProductCard
      // For somebody who would rather not install anything.
      footer={browserInHero ? null : (
        <p className="n-dl-card-guide">
          <a className="n-text-link" href={signInUrl}>
            {copy.hero.browser} <FontAwesomeIcon aria-hidden="true" icon={faArrowRight} />
          </a>
        </p>
      )}
      product="desktop"
      tag={copy.desktop.tag}
      text={copy.desktop.text}
    >
      {ordered(platforms, mine).map((platform) => {
        const choices = choicesFor(manifest, 'desktop', platform, visitor.intelMac)
        return (
          <Row
            actions={actions(choices, platform === mine)}
            key={platform}
            mine={platform === mine}
            note={(
              <>
                {note(choices)}
                {platform === 'windows' && msi
                  ? <a className="n-dl-row-link" download href={msi.url}>{copy.desktop.msi}</a>
                  : null}
              </>
            )}
            platform={platform}
          />
        )
      })}
    </ProductCard>
  )
}

const ComputerCard = ({ loaded, visitor }: CardProps) => {
  const copy = useCopy('download')
  const actions = useActions(loaded)
  const note = useRowNote()
  const manifest = manifestOf(loaded)
  const mine = isComputerPlatform(visitor.platform) ? visitor.platform : null
  return (
    <ProductCard
      footer={(
        <p className="n-dl-card-guide">
          <LocalLink className="n-text-link" to="/docs/executor-setup">
            {copy.computer.guide} <FontAwesomeIcon aria-hidden="true" icon={faArrowRight} />
          </LocalLink>
        </p>
      )}
      product="computer"
      tag={copy.computer.tag}
      text={copy.computer.text}
    >
      {ordered([...COMPUTER_PLATFORMS], mine).map((platform) => {
        const choices = choicesFor(manifest, 'computer', platform)
        return (
          <Row
            // Linux always has its instructions, so an empty row there is not "coming soon".
            actions={actions(choices, platform === mine, platform === 'linux')}
            key={platform}
            mine={platform === mine}
            note={platform === 'linux'
              ? (
                <>
                  {copy.computer.linuxText}
                  <LocalLink className="n-dl-row-link" to={linuxGuidePath}>{copy.computer.linuxGuide}</LocalLink>
                </>
              )
              : note(choices)}
            platform={platform}
          />
        )
      })}
    </ProductCard>
  )
}

export const Products = (props: CardProps) => (
  <section className="n-dl-products" id="apps">
    <div className="n-container n-dl-cards">
      <DesktopCard {...props} />
      <ComputerCard {...props} />
    </div>
  </section>
)
