import { Trans, useTranslation } from 'react-i18next'
import { Icon } from '../../../primitives/icons'
import { GuideLink } from '../../../shared/GuideLink'
import { SetupStep } from '../../../shared/SetupStep'
import { COMPUTER_SETUP_GUIDE_URL } from './computer-downloads'
import { useComputerWords } from './computer-presentation'
import { publishedTerminalChannels, type ComputersShell, type DownloadsManifest } from './computers-home-model'
import { CopyAddress } from './CopyAddress'
import { AllDownloadsLink, MacDownloadTile, WindowsDownloadTile } from './DownloadTiles'
import { InstallTerminal } from './InstallTerminal'
import { NESSIE_COMPUTER_DEFAULT_SERVER } from './OpenNessieComputer'

type ComputerSetupGuideProps = {
  manifest: DownloadsManifest
  nessieAddress: string
  onAddComputer: () => void
  onConnectThisComputer?: () => void
  shell: ComputersShell
}

const strong = <strong className="text-[color:var(--tx)]" />

/**
 * How a computer gets connected, as the two things a person does: install the
 * app for their system, then tell Nessie about the machine. It is the page's
 * empty state — somebody with no computer of their own reads this instead of
 * an empty table — and each step ends in its own button. Inside Nessie
 * Desktop the shortcut that skips the download comes first, because that app
 * already carries Nessie Computer.
 */
export const ComputerSetupGuide = ({
  manifest, nessieAddress, onAddComputer, onConnectThisComputer, shell,
}: ComputerSetupGuideProps) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  const inDesktop = shell.kind === 'desktop'
  const visitorOs = shell.kind === 'web' ? shell.visitorOs : shell.os
  const hasTerminal = publishedTerminalChannels(manifest).length > 0
  const downloads = (
    <div className="grid gap-4">
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))]">
        <MacDownloadTile target={manifest.macos} thisComputer={!inDesktop && visitorOs === 'macos'} />
        <WindowsDownloadTile target={manifest.windows} thisComputer={!inDesktop && visitorOs === 'windows'} />
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <AllDownloadsLink />
        <GuideLink href={COMPUTER_SETUP_GUIDE_URL} testId="computer-setup-guide-link">{t('add.installed.guide')}</GuideLink>
      </div>
    </div>
  )
  return (
    <div className="grid gap-8" data-testid="computer-setup-guide">
      <div className="grid max-w-2xl gap-1.5 text-sm text-[color:var(--tx2)]">
        <p className="text-base text-[color:var(--tx)]">{t('install.intro.lead')}</p>
        <p>{t('install.intro.choose')}</p>
      </div>

      {inDesktop && onConnectThisComputer ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[color:var(--accent)]
          bg-[color:var(--accent-soft)] px-4 py-3">
          <div className="grid gap-0.5 text-sm">
            <span className="font-semibold text-[color:var(--tx)]">{t('install.desktop.title', { os: words.os(shell.os) })}</span>
            <span className="text-[color:var(--tx2)]">{t('install.desktop.body')}</span>
          </div>
          <button className="admin-button admin-button-primary" onClick={onConnectThisComputer} type="button">
            <Icon name="computer" size="sm" />
            {t('connectThisComputer')}
          </button>
        </div>
      ) : null}

      <SetupStep number={1} testId="computer-setup-step-1" title={t('steps.install')}>
        <p className="max-w-2xl text-sm text-[color:var(--tx2)]">
          <Trans components={{ strong }} i18nKey="install.intro.app" ns="computersHome" />
        </p>
        <p className="flex items-start gap-2 rounded-lg bg-[color:var(--overlay-weak)] px-3 py-2 text-sm text-[color:var(--tx2)]
          sm:hidden">
          <Icon className="mt-0.5 shrink-0 text-[color:var(--tx3)]" name="circleInfo" size="sm" />
          <span>{t('install.phone')}</span>
        </p>
        {inDesktop ? (
          <details className="grid gap-4">
            <summary className="cursor-pointer list-none text-sm font-medium text-[color:var(--lnk)] hover:underline">
              {t('install.anotherComputer')}
            </summary>
            <div className="pt-4">{downloads}</div>
          </details>
        ) : downloads}
        {hasTerminal ? (
          <details className="grid gap-3" data-testid="computer-setup-terminal">
            <summary className="cursor-pointer list-none text-sm text-[color:var(--tx2)]">
              {t('install.terminalLead')}{' '}
              <span className="text-[color:var(--lnk)] hover:underline">{t('install.terminalLink')}</span>
            </summary>
            <div className="pt-3">
              <InstallTerminal defaultShell={visitorOs === 'macos' ? 'homebrew' : 'apt'} manifest={manifest} />
            </div>
          </details>
        ) : null}
      </SetupStep>

      <SetupStep number={2} testId="computer-setup-step-2" title={t('steps.connect')}>
        <p className="max-w-2xl text-sm text-[color:var(--tx2)]">
          <Trans components={{ strong }} i18nKey="connectRow.body" ns="computersHome" />
        </p>
        {/* Nessie Computer asks Nessie's own server unless told otherwise; only another server needs typing. */}
        {nessieAddress === NESSIE_COMPUTER_DEFAULT_SERVER ? null : (
          <p className="max-w-2xl text-sm leading-7 text-[color:var(--tx2)]" data-testid="computer-setup-own-server">
            <Trans
              components={{ addr: <CopyAddress address={nessieAddress} />, strong }}
              i18nKey="connectRow.ownServer"
              ns="computersHome"
            />
          </p>
        )}
        {/* The command ships with every install, so it is said wherever the code is asked for. */}
        <p className="text-xs text-[color:var(--tx3)]">
          <Trans components={{ code: <code className="font-mono" /> }} i18nKey="add.code.cli" ns="computersHome" />
        </p>
        <div>
          <button className="admin-button admin-button-primary" onClick={onAddComputer} type="button">
            <Icon name="plus" size="sm" />
            {t('addComputer')}
          </button>
        </div>
      </SetupStep>
    </div>
  )
}
