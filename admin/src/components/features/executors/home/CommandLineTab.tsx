import { useTranslation } from 'react-i18next'
import type { ComputersShell, DownloadsManifest } from './computers-home-model'
import { ConnectItRow } from './ConnectItRow'
import { InstallTerminal } from './InstallTerminal'

type CommandLineTabProps = {
  manifest: DownloadsManifest
  nessieAddress: string
  onAddComputer: () => void
  shell: ComputersShell
}

/** The terminal install: Homebrew on a Mac, the signed APT and RPM repositories on Linux. */
export const CommandLineTab = ({ manifest, nessieAddress, onAddComputer, shell }: CommandLineTabProps) => {
  const { t } = useTranslation('computersHome')
  const visitorOs = shell.kind === 'web' ? shell.visitorOs : shell.os
  return (
    <div className="grid gap-6">
      <div className="grid max-w-2xl gap-1">
        <p className="text-base text-[color:var(--tx)]">{t('cli.lead')}</p>
        <p className="text-sm text-[color:var(--tx2)]">{t('cli.body')}</p>
      </div>
      <InstallTerminal defaultShell={visitorOs === 'macos' ? 'homebrew' : 'apt'} manifest={manifest} />
      <ConnectItRow heading={t('connectRow.then')} nessieAddress={nessieAddress} onAddComputer={onAddComputer} />
    </div>
  )
}
