// The top of the download page: one action for the device the visitor is on.
//
// A Mac leads with the Mac app and keeps Windows as a small link beside it; a
// Windows PC the other way round. A device with nothing to install yet is told
// so and sent to Nessie in the browser, never to a button that would fail.
// Which of these a visitor gets is `heroPlan` (`choices.ts`).
import { faApple, faLinux, faWindows } from '@fortawesome/free-brands-svg-icons'
import { faDownload, type IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { ReactNode } from 'react'

import { signInUrl } from '../../home/content'
import { Button } from '../../home/ui'
import { fill, useCopy } from '../../i18n/catalog'
import { useLocale } from '../../i18n/locale-context'
import { LocalLink } from '../../i18n/paths'
import type { ComputerPlatform, HeroPlan, OtherDownload } from './choices'
import { longDate, megabytes } from './format'
import type { DownloadFile, Loaded } from './manifest'

export const platformIcons: Record<ComputerPlatform, IconDefinition> = {
  linux: faLinux,
  mac: faApple,
  windows: faWindows,
}

/** Where Nessie Computer's Linux packages and their commands are documented. */
export const linuxGuidePath = '/docs/executor-setup#debian-ubuntu'

export const DownloadLink = ({ children, className, file, icon = faDownload }: {
  children: ReactNode
  className: string
  file: DownloadFile
  icon?: IconDefinition
}) => (
  <a className={className} download href={file.url}>
    <FontAwesomeIcon aria-hidden="true" className="n-btn-icon" icon={icon} />
    {children}
  </a>
)

type HeroProps = {
  loaded: Loaded
  /** Null until the list of downloads has arrived. */
  plan: HeroPlan | null
  retry: () => void
}

const HeroAction = ({ loaded, plan, retry }: HeroProps) => {
  const copy = useCopy('download')
  const { tag } = useLocale()
  if (loaded.status === 'failed') {
    return (
      <>
        <p className="n-dl-status">{copy.hero.failed}</p>
        <button className="n-btn n-btn-ghost" onClick={retry} type="button">{copy.hero.retry}</button>
      </>
    )
  }
  if (!plan) return <p className="n-dl-status">{copy.hero.loading}</p>

  /** "Mac", or "Mac (Intel)" for a Mac's other processor. */
  const named = ({ chip, platform }: OtherDownload) =>
    (chip ? `${copy.platforms[platform]} (${copy.arch[chip]})` : copy.platforms[platform])
  const otherLinks = (template: string) => plan.others.map((other) => (
    <DownloadLink className="n-dl-also-link" file={other.file} icon={platformIcons[other.platform]} key={other.file.name}>
      {fill(template, { platform: named(other) })}
    </DownloadLink>
  ))

  if (plan.kind === 'download') {
    const { chip, file, platform } = plan
    const meta = fill(copy.fileMeta, {
      date: longDate(file.publishedAt, tag),
      size: megabytes(file.size, tag),
      version: file.version,
    })
    return (
      <>
        <DownloadLink className="n-btn n-dl-main" file={file} icon={platformIcons[platform]}>
          {fill(copy.hero.downloadFor, { platform: copy.platforms[platform] })}
        </DownloadLink>
        {/* A Mac download says which processor it is for. */}
        <p className="n-dl-meta">{chip ? `${copy.arch[chip]} · ${meta}` : meta}</p>
        {plan.others.length > 0 && <p className="n-dl-also">{otherLinks(copy.hero.alsoFor)}</p>}
      </>
    )
  }

  if (plan.kind === 'browser') {
    const why = plan.reason === 'phone' ? copy.hero.phone
      : plan.reason === 'linux' ? copy.hero.linux
        : fill(copy.hero.notYet, { platform: copy.platforms[plan.platform] })
    const guide = plan.reason === 'linux'
      && <LocalLink className="n-dl-also-link" to={linuxGuidePath}>{copy.hero.linuxGuide}</LocalLink>
    return (
      <>
        <p className="n-dl-status">{why}</p>
        <Button href={signInUrl}>{copy.hero.browser}</Button>
        {/* With nothing for this device, another platform's app is a download in its own right, not an "also". */}
        {(guide || plan.others.length > 0) && <p className="n-dl-also">{guide}{otherLinks(copy.hero.downloadFor)}</p>}
      </>
    )
  }

  return plan.others.length > 0
    ? (
      <div className="n-dl-pair">
        {plan.others.map((other) => (
          <DownloadLink className="n-btn n-dl-main" file={other.file} icon={platformIcons[other.platform]} key={other.file.name}>
            {fill(copy.hero.downloadFor, { platform: named(other) })}
          </DownloadLink>
        ))}
      </div>
    )
    : <p className="n-dl-status">{copy.comingSoon}</p>
}

export const DownloadHero = (props: HeroProps) => {
  const page = useCopy('pageMeta').pages.download
  return (
    <section className="n-dl-head">
      <p className="n-kicker">{page.navLabel}</p>
      <h1>{page.title}</h1>
      <p className="n-lede">{page.summary}</p>
      <div aria-live="polite" className="n-dl-action">
        <HeroAction {...props} />
      </div>
    </section>
  )
}
