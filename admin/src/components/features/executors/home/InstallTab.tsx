import { Icon } from '../../../primitives/icons'
import { NessieComputerIcon } from './computer-glyphs'
import { OS_LABELS, type ComputersShell, type DownloadsManifest } from './computers-home-model'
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

/**
 * Step 1: what a computer is for, and the app that makes one usable — drawn as
 * the two desktops a person recognises. Inside Nessie Desktop the shortcut
 * that skips the download comes first, because that app already carries
 * Nessie Computer.
 */
export const InstallTab = ({
  manifest, nessieAddress, onAddComputer, onConnectThisComputer, onShowCommandLine, shell,
}: InstallTabProps) => {
  const inDesktop = shell.kind === 'desktop'
  const visitorOs = shell.kind === 'web' ? shell.visitorOs : undefined
  return (
    <div className="grid gap-6">
      {inDesktop && onConnectThisComputer ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[color:var(--accent)]
          bg-[color:var(--accent-soft)] px-4 py-3">
          <div className="grid gap-0.5 text-sm">
            <span className="font-semibold text-[color:var(--tx)]">
              You are reading this in Nessie Desktop on this {OS_LABELS[shell.os]} ({shell.machineName}).
            </span>
            <span className="text-[color:var(--tx2)]">
              Nessie Desktop already includes Nessie Computer, so there is nothing to download for this machine.
            </span>
          </div>
          <button className="admin-button admin-button-primary inline-flex items-center gap-1.5" onClick={onConnectThisComputer}
            type="button">
            <Icon name="computer" size="sm" />
            Connect this computer
          </button>
        </div>
      ) : null}

      {inDesktop ? null : (
      <div className="flex items-start gap-4">
        <span className="hidden shrink-0 sm:block"><NessieComputerIcon size={56} /></span>
        <div className="grid max-w-2xl gap-2 text-sm text-[color:var(--tx2)]">
          <p className="text-base text-[color:var(--tx)]">
            An agent in Nessie has no computer of its own. To open files, run programs or use a website,
            it needs one of yours.
          </p>
          <p>
            Install <strong className="text-[color:var(--tx)]">Nessie Computer</strong> on the Mac, PC or Linux machine
            the agent should use — every computer needs its own copy. It is a separate app from Nessie itself:
            look for the icon with the plus.
          </p>
          <p>
            You choose which folders, programs and websites it may use, on that computer. Nothing changes
            until you approve it.
          </p>
        </div>
      </div>
      )}

      <p className={`flex items-start gap-2 rounded-lg bg-[color:var(--overlay-weak)] px-3 py-2 text-sm text-[color:var(--tx2)]
        sm:hidden ${inDesktop ? 'hidden' : ''}`}>
        <Icon className="mt-0.5 shrink-0 text-[color:var(--tx3)]" name="circleInfo" size="sm" />
        <span>On a phone? Do the install on the computer itself. Come back here afterwards to type in its code.</span>
      </p>

      {inDesktop ? (
        <details className="grid gap-4">
          <summary className="cursor-pointer list-none text-sm font-medium text-[color:var(--lnk)] hover:underline">
            Install on another computer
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

      <p className="text-sm text-[color:var(--tx2)]">
        Linux, or prefer a terminal?{' '}
        <button className="text-[color:var(--lnk)] hover:underline" onClick={onShowCommandLine} type="button">
          Install from the command line
        </button>
        .
      </p>

      <ConnectItRow heading={inDesktop ? 'Then connect it' : 'Step 2 · Connect it to Nessie'} nessieAddress={nessieAddress}
        onAddComputer={onAddComputer} />
    </div>
  )
}
