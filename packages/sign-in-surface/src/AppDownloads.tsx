import { faAndroid, faApple, faLinux, faWindows } from '@fortawesome/free-brands-svg-icons'
import { faChevronDown } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useId, useState } from 'react'
import {
  APP_DOWNLOADS,
  downloadUrl,
  EXECUTOR_DOWNLOADS,
  RELEASES_PAGE,
} from './downloads'

const Description = ({ detail, label }: { detail: string; label: string }) => (
  <span className="signin-app-text">
    <span className="signin-app-label">{label}</span>
    <span className="signin-app-detail">{detail}</span>
  </span>
)

export type AppDownloadsCopy = {
  heading: string
  more: string
  androidDetail: string
  comingSoon: string
  iphoneAndIpad: string
  appleSilicon: string
  intel: string
  windowsDetail: string
  macM1AndLater: string
  intelProcessors: string
  executorLabel: string
  executorNote: string
  releases: string
}

const DEFAULT_COPY: AppDownloadsCopy = {
  heading: 'Desktop & mobile apps',
  more: 'More',
  androidDetail: APP_DOWNLOADS.android.detail,
  comingSoon: 'Coming soon',
  iphoneAndIpad: 'iPhone & iPad',
  appleSilicon: APP_DOWNLOADS.macAppleSilicon.detail,
  intel: APP_DOWNLOADS.macIntel.detail,
  windowsDetail: APP_DOWNLOADS.windows.detail,
  macM1AndLater: 'M1 and later',
  intelProcessors: 'Intel processors',
  executorLabel: EXECUTOR_DOWNLOADS.macAppleSilicon.label,
  executorNote: 'A Mac that only runs an executor — the machine an agent does local work on — needs this instead of the app above. Nessie Desktop already carries it.',
  releases: 'Checksums and earlier releases on GitHub',
}

/** Compact platform downloads; architecture choices and secondary tools expand inline. */
export const AppDownloads = ({ copy = DEFAULT_COPY }: { copy?: AppDownloadsCopy }) => {
  const [macOpen, setMacOpen] = useState(false)
  const macChoicesId = useId()

  return (
    <div className="signin-downloads">
      <div className="signin-divider">{copy.heading}</div>
      <div className="signin-apps signin-apps-desktop">
        <button
          aria-controls={macChoicesId}
          aria-expanded={macOpen}
          className="signin-app"
          onClick={() => setMacOpen((open) => !open)}
          type="button"
        >
          <FontAwesomeIcon aria-hidden="true" className="signin-app-icon" icon={faApple} />
          <span className="signin-app-label">Mac</span>
          <FontAwesomeIcon aria-hidden="true" className="signin-app-chevron" icon={faChevronDown} />
        </button>
        <a className="signin-app" href={downloadUrl(APP_DOWNLOADS.windows)}>
          <FontAwesomeIcon aria-hidden="true" className="signin-app-icon" icon={faWindows} />
          <span className="signin-app-label">{APP_DOWNLOADS.windows.label}</span>
        </a>
        <a className="signin-app" href={downloadUrl(APP_DOWNLOADS.linux)}>
          <FontAwesomeIcon aria-hidden="true" className="signin-app-icon" icon={faLinux} />
          <span className="signin-app-label">{APP_DOWNLOADS.linux.label}</span>
        </a>
        <a className="signin-app" href={downloadUrl(APP_DOWNLOADS.android)}>
          <FontAwesomeIcon aria-hidden="true" className="signin-app-icon" icon={faAndroid} />
          <span className="signin-app-label">{APP_DOWNLOADS.android.label}</span>
        </a>
      </div>
      <div
        className="signin-apps signin-apps-mobile signin-app-choices"
        hidden={!macOpen}
        id={macChoicesId}
      >
        <a className="signin-app" href={downloadUrl(APP_DOWNLOADS.macAppleSilicon)}>
          <FontAwesomeIcon aria-hidden="true" className="signin-app-icon" icon={faApple} />
          <Description detail={copy.macM1AndLater} label={copy.appleSilicon} />
        </a>
        <a className="signin-app" href={downloadUrl(APP_DOWNLOADS.macIntel)}>
          <FontAwesomeIcon aria-hidden="true" className="signin-app-icon" icon={faApple} />
          <Description detail={copy.intelProcessors} label={copy.intel} />
        </a>
      </div>
      <details className="signin-downloads-more">
        <summary>{copy.more}</summary>
        <p className="signin-app-note">
          {copy.executorNote}
        </p>
        <div className="signin-apps signin-apps-mobile">
          <a className="signin-app" href={downloadUrl(EXECUTOR_DOWNLOADS.macAppleSilicon)}>
            <FontAwesomeIcon aria-hidden="true" className="signin-app-icon" icon={faApple} />
            <Description
              detail={copy.appleSilicon}
              label={copy.executorLabel}
            />
          </a>
        </div>
        <a className="signin-app-releases" href={RELEASES_PAGE} rel="noreferrer" target="_blank">
          {copy.releases}
        </a>
      </details>
    </div>
  )
}
