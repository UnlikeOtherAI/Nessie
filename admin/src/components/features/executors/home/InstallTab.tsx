import { Trans, useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { NessieComputerIcon } from './computer-glyphs'
import { useComputerWords } from './computer-presentation'
import { publishedTerminalChannels, type ComputersShell, type DownloadsManifest } from './computers-home-model'
import { ConnectItRow } from './ConnectItRow'
import { MacDownloadTile, WindowsDownloadTile } from './DownloadTiles'

type InstallTabProps = {
  manifest: DownloadsManifest
  nessieAddress: string
  onAddComputer: () => void
  onConnectThisComputer?: () => void
  onShowCommandLine: () => void
  shell: ComputersShell
}

const strong = <strong className="text-[color:var(--tx)]" />

/**
 * Step 1: what a computer is for, and the app that makes one usable — drawn as
 * the two desktops a person recognises. Inside Nessie Desktop the shortcut
 * that skips the download comes first, because that app already carries
 * Nessie Computer.
 */
export const InstallTab = ({
  manifest, nessieAddress, onAddComputer, onConnectThisComputer, onShowCommandLine, shell,
}: InstallTabProps) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  const inDesktop = shell.kind === 'desktop'
  const visitorOs = shell.kind === 'web' ? shell.visitorOs : undefined
  const hasTerminal = publishedTerminalChannels(manifest).length > 0
  return (
    <div className="grid gap-6">
      {inDesktop && onConnectThisComputer ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[color:var(--accent)]
          bg-[color:var(--accent-soft)] px-4 py-3">
          <div className="grid gap-0.5 text-sm">
            <span className="font-semibold text-[color:var(--tx)]">{t('install.desktop.title', { os: words.os(shell.os) })}</span>
            <span className="text-[color:var(--tx2)]">{t('install.desktop.body')}</span>
          </div>
          <button className="admin-button admin-button-primary inline-flex items-center gap-1.5" onClick={onConnectThisComputer}
            type="button">
            <Icon name="computer" size="sm" />
            {t('connectThisComputer')}
          </button>
        </div>
      ) : null}

      {inDesktop ? null : (
        <div className="flex items-start gap-4">
          <span className="hidden shrink-0 sm:block"><NessieComputerIcon size={56} /></span>
          <div className="grid max-w-2xl gap-2 text-sm text-[color:var(--tx2)]">
            <p className="text-base text-[color:var(--tx)]">{t('install.intro.lead')}</p>
            <p><Trans components={{ strong }} i18nKey="install.intro.app" ns="computersHome" /></p>
            <p>{t('install.intro.choose')}</p>
          </div>
        </div>
      )}

      <p className={`flex items-start gap-2 rounded-lg bg-[color:var(--overlay-weak)] px-3 py-2 text-sm text-[color:var(--tx2)]
        sm:hidden ${inDesktop ? 'hidden' : ''}`}>
        <Icon className="mt-0.5 shrink-0 text-[color:var(--tx3)]" name="circleInfo" size="sm" />
        <span>{t('install.phone')}</span>
      </p>

      {inDesktop ? (
        <details className="grid gap-4">
          <summary className="cursor-pointer list-none text-sm font-medium text-[color:var(--lnk)] hover:underline">
            {t('install.anotherComputer')}
          </summary>
          <div className="grid gap-6 pt-4 sm:grid-cols-2">
            <MacDownloadTile target={manifest.macos} />
            <WindowsDownloadTile target={manifest.windows} />
          </div>
        </details>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2">
          <MacDownloadTile target={manifest.macos} thisComputer={visitorOs === 'macos'} />
          <WindowsDownloadTile target={manifest.windows} thisComputer={visitorOs === 'windows'} />
        </div>
      )}

      {hasTerminal ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {t('install.terminalLead')}{' '}
          <button className="text-[color:var(--lnk)] hover:underline" onClick={onShowCommandLine} type="button">
            {t('install.terminalLink')}
          </button>
        </p>
      ) : null}

      <ConnectItRow heading={inDesktop ? t('connectRow.then') : t('connectRow.step2')} nessieAddress={nessieAddress}
        onAddComputer={onAddComputer} />
    </div>
  )
}
