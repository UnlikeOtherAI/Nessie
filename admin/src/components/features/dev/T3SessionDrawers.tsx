import { useState } from 'react'
import { useTranslation } from 'react-i18next'

export type T3HeaderDrawer = 'terminal' | 'branches' | 'folder' | null

export const T3SessionDrawerPanel = ({
  drawer,
  machineLabel,
  projectTitle,
  threadId,
  branch,
  worktreePath,
  pullRequestCount,
  bridgeReady = false,
  onInspect,
  copiedId,
  onCopy,
  onClose,
  onOpenComputer,
  onOpenExternal,
}: {
  drawer: Exclude<T3HeaderDrawer, null>
  machineLabel: string
  projectTitle?: string | null
  threadId: string
  branch?: string | null
  worktreePath?: string | null
  pullRequestCount: number
  bridgeReady?: boolean
  onInspect?: (kind: 'diff' | 'workspace') => Promise<unknown>
  copiedId: string | null
  onCopy: (id: string, value: string) => void
  onClose: () => void
  onOpenComputer?: () => void
  onOpenExternal?: () => void
}) => {
  const { t } = useTranslation('dev')
  const [diffText, setDiffText] = useState<string | null>(null)
  const [files, setFiles] = useState<string[] | null>(null)
  const [drawerBusy, setDrawerBusy] = useState(false)
  const [drawerError, setDrawerError] = useState<string | null>(null)

  const loadDiff = async () => {
    if (!onInspect || drawerBusy) return
    setDrawerBusy(true)
    setDrawerError(null)
    try {
      const res = await onInspect('diff')
      const text = typeof res === 'string'
        ? res
        : res && typeof res === 'object' && 'diff' in res && typeof (res as { diff?: unknown }).diff === 'string'
          ? (res as { diff: string }).diff
          : ''
      setDiffText(text || t('t3Session.drawers.emptyDiff'))
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : t('t3Session.drawers.loadFailed'))
    } finally {
      setDrawerBusy(false)
    }
  }

  const loadFiles = async () => {
    if (!onInspect || !worktreePath || drawerBusy) return
    setDrawerBusy(true)
    setDrawerError(null)
    try {
      const res = await onInspect('workspace')
      const entries = res && typeof res === 'object' && 'entries' in res && Array.isArray((res as { entries?: unknown }).entries)
        ? (res as { entries: Array<{ path?: string; name?: string }> }).entries
          .map(entry => entry.path || entry.name || '')
          .filter(Boolean)
          .slice(0, 120)
        : []
      setFiles(entries)
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : t('t3Session.drawers.loadFailed'))
    } finally {
      setDrawerBusy(false)
    }
  }

  const drawerAriaLabel = drawer === 'terminal'
    ? t('t3Session.drawers.terminal')
    : drawer === 'branches'
      ? t('t3Session.drawers.branches')
      : t('t3Session.drawers.workspace')
  const drawerHeading = drawer === 'terminal'
    ? t('t3Session.drawers.terminalTitle', { machine: machineLabel })
    : drawer === 'branches'
      ? t('t3Session.drawers.branchesTitle')
      : t('t3Session.drawers.workspaceTitle', {
        project: projectTitle || t('t3Session.drawers.sessionFallback'),
      })

  return (
    <section
      role="region"
      aria-label={drawerAriaLabel}
      className="shrink-0 border-b border-[color:var(--sep)] bg-[var(--panel)] px-4 py-3 text-xs text-[color:var(--tx2)]"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-semibold uppercase tracking-wide text-[color:var(--tx2)]">
          {drawerHeading}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded px-1.5 py-0.5 text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)] hover:text-[color:var(--tx)]"
        >
          {t('t3Session.close')}
        </button>
      </div>
      {drawer === 'terminal' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[color:var(--tx2)]">
            {t('t3Session.drawers.computerSession', {
              machine: machineLabel,
              id: threadId.slice(0, 12),
            })}
          </span>
          <div className="flex items-center gap-2">
            {onOpenComputer ? (
              <button
                type="button"
                onClick={onOpenComputer}
                className="rounded-lg border border-[color:var(--sep)] bg-[var(--panel-soft)] px-2.5 py-1 font-medium text-[color:var(--tx)] hover:bg-[var(--overlay-weak)]"
              >
                {t('t3Session.drawers.openComputer')}
              </button>
            ) : null}
            {onOpenExternal ? (
              <button
                type="button"
                onClick={onOpenExternal}
                className="rounded-lg bg-[var(--panel-soft)] px-2.5 py-1 font-medium text-[color:var(--tx)] hover:bg-[var(--overlay-weak)]"
              >
                {t('t3Session.drawers.openInT3')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {drawer === 'branches' ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-[var(--panel-soft)] px-2 py-0.5 font-mono text-[11px] text-[color:var(--tx)]">
                {branch || t('t3Session.drawers.defaultBranch')}
              </span>
              {branch ? (
                <button
                  type="button"
                  onClick={() => onCopy('branch', branch)}
                  className="rounded px-1.5 py-0.5 text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)] hover:text-[color:var(--tx)]"
                >
                  {copiedId === 'branch' ? t('t3Session.copied') : t('t3Session.copy')}
                </button>
              ) : null}
              {pullRequestCount > 0 ? (
                <span className="font-medium text-[color:var(--success-text)]">
                  {t('t3Session.drawers.prCount', { count: pullRequestCount })}
                </span>
              ) : (
                <span className="text-[color:var(--tx3)]">{t('t3Session.drawers.noOpenPrs')}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {bridgeReady && onInspect ? (
                <button
                  type="button"
                  disabled={drawerBusy}
                  onClick={() => void loadDiff()}
                  className="rounded-lg border border-[color:var(--sep)] bg-[var(--panel-soft)] px-2.5 py-1 font-medium text-[color:var(--tx)] hover:bg-[var(--overlay-weak)] disabled:opacity-50"
                >
                  {drawerBusy ? t('detail.loading') : t('t3Session.drawers.loadDiff')}
                </button>
              ) : null}
              {onOpenExternal ? (
                <button
                  type="button"
                  onClick={onOpenExternal}
                  className="rounded-lg bg-[var(--panel-soft)] px-2.5 py-1 font-medium text-[color:var(--tx)] hover:bg-[var(--overlay-weak)]"
                >
                  {t('t3Session.drawers.inspectDiffInT3')}
                </button>
              ) : null}
            </div>
          </div>
          {diffText !== null ? (
            <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-[var(--panel)] p-2 font-mono text-[11px] text-[color:var(--tx2)]">
              {diffText}
            </pre>
          ) : null}
        </div>
      ) : null}
      {drawer === 'folder' ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-[color:var(--tx)]">
                {projectTitle || t('t3Session.drawers.localWorkspace')}
              </span>
              <span className="text-[color:var(--tx3)]">
                {t('t3Session.drawers.onMachine', { machine: machineLabel })}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {bridgeReady && onInspect && worktreePath ? (
                <button
                  type="button"
                  disabled={drawerBusy}
                  onClick={() => void loadFiles()}
                  className="rounded-lg border border-[color:var(--sep)] bg-[var(--panel-soft)] px-2.5 py-1 font-medium text-[color:var(--tx)] hover:bg-[var(--overlay-weak)] disabled:opacity-50"
                >
                  {drawerBusy ? t('detail.loading') : t('t3Session.drawers.listFiles')}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onCopy('thread-id', threadId)}
                className="rounded-lg border border-[color:var(--sep)] bg-[var(--panel-soft)] px-2.5 py-1 text-[color:var(--tx2)] hover:bg-[var(--overlay-weak)]"
              >
                {copiedId === 'thread-id' ? t('t3Session.idCopied') : t('t3Session.copyThreadId')}
              </button>
              {onOpenExternal ? (
                <button
                  type="button"
                  onClick={onOpenExternal}
                  className="rounded-lg bg-[var(--panel-soft)] px-2.5 py-1 font-medium text-[color:var(--tx)] hover:bg-[var(--overlay-weak)]"
                >
                  {t('t3Session.drawers.openFilesInT3')}
                </button>
              ) : null}
            </div>
          </div>
          {files !== null ? (
            <ul className="max-h-52 overflow-y-auto rounded-lg bg-[var(--panel)] p-2 font-mono text-[11px] text-[color:var(--tx2)]">
              {files.length ? files.map(file => <li key={file} className="truncate py-0.5">{file}</li>)
                : <li className="text-[color:var(--tx3)]">{t('t3Session.drawers.noFiles')}</li>}
            </ul>
          ) : null}
        </div>
      ) : null}
      {drawerError ? <p role="alert" className="mt-2 text-xs text-[color:var(--danger-text)]">{drawerError}</p> : null}
    </section>
  )
}
