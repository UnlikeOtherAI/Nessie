import { useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { DOWNLOAD_PAGE_URL } from './computer-downloads'
import { OsGlyph } from './computer-glyphs'
import { useComputerWords } from './computer-presentation'
import type { ComputerOs, DownloadTarget } from './computers-home-model'

type TileProps = {
  /** Tighter padding, for the dialog. */
  compact?: boolean
  /** Said beside the system's name when this is the computer the page is read on. */
  thisComputer?: boolean
  /** Absent while no installer for the platform is published: the card then says so and downloads nothing. */
  target?: DownloadTarget
}

/**
 * One operating system's download: the system's own mark and name, what it
 * needs, and one button. Two of these side by side are plainly two apps for
 * two systems; a platform with no installer yet keeps its card, with the
 * button off and "Coming soon" beside it, so nobody hunts for a link that is
 * not there.
 */
const PlatformCard = ({ caption, compact, label, os, target, thisComputer }: TileProps & {
  caption: string
  label: string
  os: ComputerOs
}) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  return (
    <div className={`admin-card grid content-start ${compact ? 'gap-3 p-4' : 'gap-4 p-5'}`} data-testid={`download-${os}`}>
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-[color:var(--overlay-weak)]
          text-[color:var(--tx)]">
          <OsGlyph className="h-6 w-6" os={os} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold text-[color:var(--tx)]">{words.os(os)}</span>
            {thisComputer ? <Pill size="sm" tone="accent" uppercase={false}>{t('download.thisComputer')}</Pill> : null}
            {target ? null : <Pill size="sm" tone="warning" uppercase={false}>{t('download.soon')}</Pill>}
          </div>
          <p className="mt-0.5 text-xs text-[color:var(--tx3)]">{caption}</p>
        </div>
      </div>
      {target ? (
        <a className="admin-button admin-button-primary w-full" download href={target.url}>{label}</a>
      ) : (
        <button className="admin-button admin-button-secondary w-full" disabled type="button">{label}</button>
      )}
    </div>
  )
}

export const MacDownloadTile = (props: TileProps) => {
  const { t } = useTranslation('computersHome')
  return <PlatformCard {...props} caption={t('download.mac.requirement')} label={t('download.mac.label')} os="macos" />
}

export const WindowsDownloadTile = (props: TileProps) => {
  const { t } = useTranslation('computersHome')
  return (
    <PlatformCard {...props} caption={t('download.windows.requirement')} label={t('download.windows.label')} os="windows" />
  )
}

/**
 * The way to everything the two tiles do not hold: the Linux packages and how
 * to install them, and each file's version and checksum, on the public
 * download page. Drawn under the tiles wherever they are.
 */
export const AllDownloadsLink = () => {
  const { t } = useTranslation('computersHome')
  return (
    <a className="inline-flex w-fit items-center gap-1.5 text-sm text-[color:var(--lnk)] hover:underline"
      data-testid="all-downloads-link" href={DOWNLOAD_PAGE_URL} rel="noreferrer" target="_blank">
      {t('download.page')}
      <Icon name="arrowUpRight" size="sm" />
    </a>
  )
}
