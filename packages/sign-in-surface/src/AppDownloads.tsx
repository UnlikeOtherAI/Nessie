import { faAndroid, faApple, faLinux, faWindows } from '@fortawesome/free-brands-svg-icons'
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  APP_DOWNLOADS,
  downloadUrl,
  EXECUTOR_DOWNLOADS,
  RELEASES_PAGE,
  type AppDownload,
} from './downloads'

export type AppDownloadsCopy = {
  androidDetail: string
  appleSilicon: string
  windowsDetail: string
  macM1AndLater: string
  intelProcessors: string
  executorLabel: string
  executorNote: string
  releases: string
}

const DEFAULT_COPY: AppDownloadsCopy = {
  androidDetail: APP_DOWNLOADS.android.detail,
  appleSilicon: APP_DOWNLOADS.macAppleSilicon.detail,
  windowsDetail: APP_DOWNLOADS.windows.detail,
  macM1AndLater: 'M1 and later',
  intelProcessors: 'Intel processors',
  executorLabel: EXECUTOR_DOWNLOADS.macAppleSilicon.label,
  executorNote: 'A Mac that agents only work on needs this instead of the app above. Nessie Desktop already includes it.',
  releases: 'Checksums and earlier releases on GitHub',
}

const Download = ({ detail, download, icon, label }: {
  detail: string
  download: AppDownload
  icon: IconDefinition
  label: string
}) => (
  <a className="signin-app" href={downloadUrl(download)}>
    <FontAwesomeIcon aria-hidden="true" className="signin-app-icon" icon={icon} />
    <span className="signin-app-text">
      <span className="signin-app-label">{label}</span>
      <span className="signin-app-detail">{detail}</span>
    </span>
  </a>
)

/**
 * Every published build, one row each: nothing to open and nothing that reads
 * as a selection. Nessie Computer for Mac is a different product and sits
 * apart, under the line that says who needs it. The host titles the list: the
 * sign-in page opens it from its footer.
 */
export const AppDownloads = ({ copy = DEFAULT_COPY }: { copy?: AppDownloadsCopy }) => (
  <div className="signin-downloads">
    <div className="signin-apps">
      <Download
        detail={`${copy.appleSilicon} · ${copy.macM1AndLater}`}
        download={APP_DOWNLOADS.macAppleSilicon}
        icon={faApple}
        label={APP_DOWNLOADS.macAppleSilicon.label}
      />
      <Download
        detail={copy.intelProcessors}
        download={APP_DOWNLOADS.macIntel}
        icon={faApple}
        label={APP_DOWNLOADS.macIntel.label}
      />
      <Download
        detail={copy.windowsDetail}
        download={APP_DOWNLOADS.windows}
        icon={faWindows}
        label={APP_DOWNLOADS.windows.label}
      />
      <Download
        detail={APP_DOWNLOADS.linux.detail}
        download={APP_DOWNLOADS.linux}
        icon={faLinux}
        label={APP_DOWNLOADS.linux.label}
      />
      <Download
        detail={copy.androidDetail}
        download={APP_DOWNLOADS.android}
        icon={faAndroid}
        label={APP_DOWNLOADS.android.label}
      />
    </div>
    <p className="signin-app-note">{copy.executorNote}</p>
    <div className="signin-apps">
      <Download
        detail={copy.appleSilicon}
        download={EXECUTOR_DOWNLOADS.macAppleSilicon}
        icon={faApple}
        label={copy.executorLabel}
      />
    </div>
    <a className="signin-app-releases" href={RELEASES_PAGE} rel="noreferrer" target="_blank">
      {copy.releases}
    </a>
  </div>
)
