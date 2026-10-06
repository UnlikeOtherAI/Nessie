import { useState } from 'react'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Icon } from '../../../primitives/icons'
import { TabBar } from '../../../primitives/TabBar'
import type { DownloadsManifest } from './computers-home-model'

const SHELLS = ['homebrew', 'apt', 'dnf'] as const
export type Shell = (typeof SHELLS)[number]

const SHELL_TABS: ReadonlyArray<{ label: string; value: Shell }> = [
  { label: 'Mac · Homebrew', value: 'homebrew' },
  { label: 'Debian · Ubuntu', value: 'apt' },
  { label: 'Fedora · Rocky · Alma', value: 'dnf' },
]

/**
 * The command-line install, drawn as the terminal it will be pasted into. One
 * tab per package manager, the whole block copied in one press; Linux has no
 * Homebrew formula by design (docs/releasing-executor-packages.md), so its
 * two tabs are the signed APT and RPM repositories.
 */
export const InstallTerminal = ({ defaultShell = 'apt', manifest }: { defaultShell?: Shell; manifest: DownloadsManifest }) => {
  const [shell, setShell] = useTabParam('system', SHELLS, defaultShell)
  const [copied, setCopied] = useState(false)
  const lines = manifest[shell]
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1_800)
    } catch { setCopied(false) }
  }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabBar ariaLabel="Install with" collapse="never" items={SHELL_TABS} onChange={(next) => { setShell(next); setCopied(false) }}
          role="radiogroup" size="sm" value={shell} />
        <button className="admin-button admin-button-secondary inline-flex items-center gap-1.5" onClick={() => void copy()}
          type="button">
          <Icon name={copied ? 'check' : 'copy'} size="sm" />
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className="overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[color:var(--terminal-bg)]">
        <div className="flex items-center gap-2 border-b border-[color:var(--border-strong)] px-3 py-1.5">
          <span aria-hidden className="flex gap-1.5 opacity-60">
            <span className="h-2.5 w-2.5 rounded-full bg-[color:var(--danger)]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[color:var(--warning)]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[color:var(--success)]" />
          </span>
          <span className="flex-1 text-center font-mono text-[11px] text-[color:var(--terminal-fg)] opacity-70">
            Terminal — install Nessie Computer
          </span>
        </div>
        <pre className="whitespace-pre-wrap break-words px-4 py-3 font-mono text-[12.5px] leading-6 text-[color:var(--terminal-fg)]">
          {lines.map((line, index) => (
            <span className="block" key={index}>
              {line.startsWith('#') ? (
                <span className="opacity-60">{line}</span>
              ) : (
                <><span aria-hidden className="select-none text-[color:var(--warning)]">$ </span>{line}</>
              )}
            </span>
          ))}
        </pre>
      </div>
    </div>
  )
}
