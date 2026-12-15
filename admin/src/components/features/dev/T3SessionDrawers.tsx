import { useTranslation } from 'react-i18next'

export type T3HeaderDrawer = 'terminal' | 'branches' | 'folder' | null

export const T3SessionDrawerPanel = ({
  drawer,
  machineLabel,
  projectTitle,
  threadId,
  branch,
  pullRequestCount,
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
  pullRequestCount: number
  copiedId: string | null
  onCopy: (id: string, value: string) => void
  onClose: () => void
  onOpenComputer?: () => void
  onOpenExternal?: () => void
}) => {
  const { t } = useTranslation('dev')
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
      className="shrink-0 border-b border-white/10 bg-[#141417] px-4 py-3 text-xs text-[#d4d4d8]"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-semibold uppercase tracking-wide text-[#a1a1aa]">
          {drawerHeading}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="rounded px-1.5 py-0.5 text-[#a1a1aa] hover:bg-white/10 hover:text-white"
        >
          {t('t3Session.close')}
        </button>
      </div>
      {drawer === 'terminal' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[#a1a1aa]">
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
                className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 font-medium text-white hover:bg-white/10"
              >
                {t('t3Session.drawers.openComputer')}
              </button>
            ) : null}
            {onOpenExternal ? (
              <button
                type="button"
                onClick={onOpenExternal}
                className="rounded-lg bg-white/15 px-2.5 py-1 font-medium text-white hover:bg-white/20"
              >
                {t('t3Session.drawers.openInT3')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {drawer === 'branches' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-[#f4f4f5]">
              {branch || t('t3Session.drawers.defaultBranch')}
            </span>
            {branch ? (
              <button
                type="button"
                onClick={() => onCopy('branch', branch)}
                className="rounded px-1.5 py-0.5 text-[#a1a1aa] hover:bg-white/10 hover:text-white"
              >
                {copiedId === 'branch' ? t('t3Session.copied') : t('t3Session.copy')}
              </button>
            ) : null}
            {pullRequestCount > 0 ? (
              <span className="font-medium text-[#34d399]">
                {t('t3Session.drawers.prCount', { count: pullRequestCount })}
              </span>
            ) : (
              <span className="text-[#71717a]">{t('t3Session.drawers.noOpenPrs')}</span>
            )}
          </div>
          {onOpenExternal ? (
            <button
              type="button"
              onClick={onOpenExternal}
              className="rounded-lg bg-white/15 px-2.5 py-1 font-medium text-white hover:bg-white/20"
            >
              {t('t3Session.drawers.inspectDiffInT3')}
            </button>
          ) : null}
        </div>
      ) : null}
      {drawer === 'folder' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-[#f4f4f5]">
              {projectTitle || t('t3Session.drawers.localWorkspace')}
            </span>
            <span className="text-[#71717a]">
              {t('t3Session.drawers.onMachine', { machine: machineLabel })}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onCopy('thread-id', threadId)}
              className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[#d4d4d8] hover:bg-white/10"
            >
              {copiedId === 'thread-id' ? t('t3Session.idCopied') : t('t3Session.copyThreadId')}
            </button>
            {onOpenExternal ? (
              <button
                type="button"
                onClick={onOpenExternal}
                className="rounded-lg bg-white/15 px-2.5 py-1 font-medium text-white hover:bg-white/20"
              >
                {t('t3Session.drawers.openFilesInT3')}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}
