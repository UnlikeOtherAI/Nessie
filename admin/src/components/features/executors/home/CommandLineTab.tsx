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
  const visitorOs = shell.kind === 'web' ? shell.visitorOs : shell.os
  return (
    <div className="grid gap-6">
      <div className="grid max-w-2xl gap-1">
        <p className="text-base text-[color:var(--tx)]">Install Nessie Computer from a terminal on that machine.</p>
        <p className="text-sm text-[color:var(--tx2)]">
          Pick the system, press Copy, and paste the lines into a terminal on the computer the agent should use.
          Linux has no Homebrew build: its packages come signed from Nessie’s own repository.
        </p>
      </div>
      <InstallTerminal initialShell={visitorOs === 'macos' ? 'homebrew' : 'apt'} manifest={manifest} />
      <ConnectItRow heading="Then connect it" nessieAddress={nessieAddress} onAddComputer={onAddComputer} />
    </div>
  )
}
