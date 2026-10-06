import { Icon } from '../../../primitives/icons'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { OS_LABELS, type ComputersShell, type DownloadsManifest } from './computers-home-model'
import { MacDownloadTile, WindowsDownloadTile } from './DownloadTiles'
import { InstallTerminal } from './InstallTerminal'

type GetTheAppProps = {
  /** First-time readers get the explanation; people with computers get the heading only. */
  firstTime: boolean
  manifest: DownloadsManifest
  onAddComputer: () => void
  onConnectThisComputer?: () => void
  shell: ComputersShell
}

/**
 * The install block: the two desktops a person recognises, the terminal for
 * everyone else, and — inside Nessie Desktop — the shortcut that skips both,
 * because that app already carries Nessie Computer.
 */
export const GetTheApp = ({ firstTime, manifest, onAddComputer, onConnectThisComputer, shell }: GetTheAppProps) => {
  const visitorOs = shell.kind === 'web' ? shell.visitorOs : shell.os
  return (
    <section aria-labelledby="get-the-app-heading" className="grid gap-5">
      <div className="grid gap-2">
        <SectionLabel as="h2" id="get-the-app-heading" size="sm">
          {firstTime ? 'Step 1 · Install Nessie Computer' : 'Add another computer'}
        </SectionLabel>
        {firstTime ? (
          <div className="grid max-w-2xl gap-2 text-sm text-[color:var(--tx2)]">
            <p className="text-base text-[color:var(--tx)]">
              An agent in Nessie has no computer of its own. To open files, run programs or use a website,
              it needs one of yours.
            </p>
            <p>
              Install <strong className="text-[color:var(--tx)]">Nessie Computer</strong> on the Mac, PC or Linux machine
              the agent should use. Every computer needs its own copy. It is not your phone or this browser.
            </p>
            <p>
              You choose which folders, programs and websites it may use, on that computer. Nothing changes
              until you approve it.
            </p>
          </div>
        ) : (
          <p className="text-sm text-[color:var(--tx2)]">
            Install Nessie Computer on the machine, then press Add a computer and enter its code.
          </p>
        )}
      </div>

      {shell.kind === 'desktop' && onConnectThisComputer ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[color:var(--accent)]
          bg-[color:var(--accent-soft)] px-4 py-3">
          <div className="grid gap-0.5 text-sm">
            <span className="font-semibold text-[color:var(--tx)]">
              You are in Nessie Desktop on {shell.machineName}. It already includes Nessie Computer.
            </span>
            <span className="text-[color:var(--tx2)]">Nothing to download: connect this {OS_LABELS[shell.os]} in one step.</span>
          </div>
          <button className="admin-button admin-button-primary inline-flex items-center gap-1.5" onClick={onConnectThisComputer}
            type="button">
            <Icon name="computer" size="sm" />
            Connect this computer
          </button>
        </div>
      ) : null}

      <div className="grid gap-6 sm:grid-cols-2">
        <MacDownloadTile target={manifest.macos} thisComputer={visitorOs === 'macos'} />
        <WindowsDownloadTile target={manifest.windows} thisComputer={visitorOs === 'windows'} />
      </div>

      <div className="grid gap-2">
        <p className="text-sm text-[color:var(--tx2)]">
          <strong className="text-[color:var(--tx)]">Linux, or prefer the command line?</strong> Paste this into a terminal
          on that computer.
        </p>
        <InstallTerminal manifest={manifest} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[color:var(--sep)] pt-5">
        <div className="grid gap-1">
          <SectionLabel as="div" size="sm">{firstTime ? 'Step 2 · Connect it to Nessie' : 'Then connect it'}</SectionLabel>
          <p className="max-w-xl text-sm text-[color:var(--tx2)]">
            Open Nessie Computer on that machine and choose Add team. It shows an eight-digit code; press Add a computer
            here and type the code in. Nessie then waits for you to confirm on the computer.
          </p>
        </div>
        <button className="admin-button admin-button-primary inline-flex items-center gap-1.5" onClick={onAddComputer} type="button">
          <Icon name="plus" size="sm" />
          Add a computer
        </button>
      </div>
    </section>
  )
}
