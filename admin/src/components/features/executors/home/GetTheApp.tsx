import { useState } from 'react'
import { Icon } from '../../../primitives/icons'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { OS_LABELS, type ComputersShell, type DownloadsManifest } from './computers-home-model'
import { MacDownloadTile, WindowsDownloadTile } from './DownloadTiles'
import { InstallTerminal } from './InstallTerminal'

type GetTheAppProps = {
  /** First-time readers get the explanation; people with computers get the heading only. */
  firstTime: boolean
  manifest: DownloadsManifest
  /** The address Nessie Computer asks for, with a Copy button beside it. */
  nessieAddress: string
  onAddComputer: () => void
  onConnectThisComputer?: () => void
  shell: ComputersShell
}

/** The address, copied in one press; the app asks for it before it shows a code. */
export const CopyAddress = ({ address }: { address: string }) => {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1_800)
    } catch { setCopied(false) }
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-[color:var(--sep)] bg-[color:var(--panel)] py-0.5
      pl-2 pr-1 align-middle font-mono text-[13px] text-[color:var(--tx)]">
      {address}
      <button aria-label={`Copy ${address}`} className="admin-button admin-button-secondary !px-1.5 !py-1" onClick={() => void copy()}
        type="button">
        <Icon name={copied ? 'check' : 'copy'} size="sm" />
      </button>
    </span>
  )
}

/**
 * The install block: the two desktops a person recognises, the terminal for
 * everyone else, and — inside Nessie Desktop — the shortcut that skips both,
 * because that app already carries Nessie Computer. Ends with step 2, so the
 * page itself says what to do once the app is on the machine.
 */
export const GetTheApp = ({
  firstTime, manifest, nessieAddress, onAddComputer, onConnectThisComputer, shell,
}: GetTheAppProps) => {
  const inDesktop = shell.kind === 'desktop'
  const visitorOs = shell.kind === 'web' ? shell.visitorOs : undefined
  const heading = inDesktop ? 'Or connect a different computer'
    : firstTime ? 'Step 1 · Install Nessie Computer on the computer' : 'Add another computer'
  return (
    <section aria-labelledby="get-the-app-heading" className="grid gap-5">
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

      <div className="grid gap-2">
        <SectionLabel as="h2" id="get-the-app-heading" size="sm">{heading}</SectionLabel>
        {firstTime && !inDesktop ? (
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
            Install Nessie Computer on that machine, then press Add a computer and type in the code it shows.
          </p>
        )}
        <p className="flex items-start gap-2 rounded-lg bg-[color:var(--overlay-weak)] px-3 py-2 text-sm text-[color:var(--tx2)]
          sm:hidden">
          <Icon className="mt-0.5 shrink-0 text-[color:var(--tx3)]" name="circleInfo" size="sm" />
          <span>On a phone? Do the install on the computer itself. Come back here afterwards to type in its code.</span>
        </p>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <MacDownloadTile target={manifest.macos} thisComputer={visitorOs === 'macos'} />
        <WindowsDownloadTile target={manifest.windows} thisComputer={visitorOs === 'windows'} />
      </div>

      <div className="grid gap-2">
        <p className="text-sm text-[color:var(--tx2)]">
          <strong className="text-[color:var(--tx)]">Linux, or prefer the command line?</strong> Paste this into a terminal
          on that computer.
        </p>
        <InstallTerminal initialShell={visitorOs === 'macos' ? 'homebrew' : 'apt'} manifest={manifest} />
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4 border-t border-[color:var(--sep)] pt-5">
        <div className="grid max-w-xl gap-1.5">
          <SectionLabel as="div" size="sm">{firstTime && !inDesktop ? 'Step 2 · Connect it to Nessie' : 'Then connect it'}</SectionLabel>
          <p className="text-sm text-[color:var(--tx2)]">
            Open Nessie Computer on that machine and choose <strong className="text-[color:var(--tx)]">Add team</strong>.
            When it asks for your Nessie address, enter <CopyAddress address={nessieAddress} />. It then shows an
            eight-digit code: press Add a computer here and type the code in.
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
