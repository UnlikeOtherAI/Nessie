import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Pill } from '../../../primitives/Pill'
import { NessieComputerIcon } from './computer-glyphs'
import type { DownloadTarget } from './computers-home-model'

const MAC_FONT = '-apple-system, "SF Pro Text", "Helvetica Neue", system-ui, sans-serif'
const WINDOWS_FONT = '"Segoe UI Variable", "Segoe UI", system-ui, sans-serif'

type TileProps = {
  /** Smaller window and icon, for the dialog. */
  compact?: boolean
  /** Said under the window when this is the computer the page is read on. */
  thisComputer?: boolean
  /** Absent while no installer for the platform is published: the tile then says so and downloads nothing. */
  target?: DownloadTarget
}

/**
 * The whole window is the download, and so is the button under it: a person
 * who has never seen an executor recognises an app icon on a desktop, and a
 * person who only trusts buttons gets one. The window's own controls are
 * drawn muted so nobody tries to close it.
 */
const TileFrame = ({ caption, children, label, target, thisComputer }: TileProps & {
  caption: string
  children: ReactNode
  label: string
}) => {
  const { t } = useTranslation('computersHome')
  const body = (
    <>
      {children}
      <span className="mt-3 grid justify-items-start gap-1.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className={`admin-button ${thisComputer && target ? 'admin-button-primary' : 'admin-button-secondary'}
            pointer-events-none`}>
            {target ? label : t('download.comingSoon', { label })}
          </span>
          {thisComputer ? <Pill height="control" tone="accent" uppercase={false}>{t('download.thisComputer')}</Pill> : null}
        </span>
        <span className="text-xs text-[color:var(--tx3)]">{caption}</span>
      </span>
    </>
  )
  const frame = 'group block min-w-0 rounded-xl text-left outline-none focus-visible:ring-2 '
    + 'focus-visible:ring-[color:var(--accent)]'
  return target ? (
    <a aria-label={`${label}: ${caption}`} className={frame} download href={target.url}>{body}</a>
  ) : (
    <div aria-disabled className={`${frame} opacity-70`}>{body}</div>
  )
}

/** A Finder window in icon view, with the app sitting in it. */
export const MacDownloadTile = (props: TileProps) => {
  const { t } = useTranslation('computersHome')
  return (
    <TileFrame {...props} caption={t('download.mac.requirement')} label={t('download.mac.label')}>
      <span className="block overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-sm
        transition-shadow group-hover:shadow-md">
        <span className="flex items-center gap-2 border-b border-[color:var(--sep)] bg-[color:var(--panel-soft)] px-3 py-2">
          <span aria-hidden className="flex gap-1.5 opacity-50">
            <span className="h-3 w-3 rounded-full bg-[color:var(--danger)]" />
            <span className="h-3 w-3 rounded-full bg-[color:var(--warning)]" />
            <span className="h-3 w-3 rounded-full bg-[color:var(--success)]" />
          </span>
          <span className="flex-1 text-center text-xs font-medium text-[color:var(--tx3)]" style={{ fontFamily: MAC_FONT }}>
            {t('download.mac.folder')}
          </span>
          <span aria-hidden className="w-11" />
        </span>
        <span className={`flex flex-col items-center gap-2 px-6 ${props.compact ? 'py-4' : 'py-7'}`}>
          <NessieComputerIcon size={props.compact ? 56 : 72} />
          <span
            className="rounded px-1.5 py-0.5 text-[13px] text-[color:var(--tx)] group-hover:bg-[color:var(--accent-soft)]"
            style={{ fontFamily: MAC_FONT }}
          >
            {t('appName')}
          </span>
        </span>
      </span>
    </TileFrame>
  )
}

/** A Windows 11 window with the app on its desktop. */
export const WindowsDownloadTile = (props: TileProps) => {
  const { t } = useTranslation('computersHome')
  return (
    <TileFrame {...props} caption={t('download.windows.requirement')} label={t('download.windows.label')}>
      <span className="block overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-sm
        transition-shadow group-hover:shadow-md">
        <span className="flex items-center border-b border-[color:var(--sep)] bg-[color:var(--panel-soft)] py-1.5 pl-3 pr-1">
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-[color:var(--tx3)]"
            style={{ fontFamily: WINDOWS_FONT }}>
            {t('appName')}
          </span>
          <span aria-hidden className="flex shrink-0 text-[color:var(--tx3)] opacity-50" style={{ fontFamily: WINDOWS_FONT }}>
            <span className="w-9 text-center text-xs leading-6">{'—'}</span>
            <span className="w-9 text-center text-xs leading-6">{'☐'}</span>
            <span className="w-9 text-center text-xs leading-6">{'✕'}</span>
          </span>
        </span>
        <span className={`flex flex-col items-center gap-2 px-6 ${props.compact ? 'py-4' : 'py-7'}`}>
          <NessieComputerIcon shape="square" size={props.compact ? 56 : 72} />
          <span className="px-1.5 py-0.5 text-[13px] text-[color:var(--tx)]" style={{ fontFamily: WINDOWS_FONT }}>
            {t('appName')}
          </span>
        </span>
      </span>
    </TileFrame>
  )
}
