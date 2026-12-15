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
}) => (
  <section
    role="region"
    aria-label={drawer === 'terminal' ? 'Terminal' : drawer === 'branches' ? 'Branches' : 'Workspace'}
    className="shrink-0 border-b border-white/10 bg-[#141417] px-4 py-3 text-xs text-[#d4d4d8]"
  >
    <div className="mb-2 flex items-center justify-between gap-2">
      <span className="font-semibold uppercase tracking-wide text-[#a1a1aa]">
        {drawer === 'terminal'
          ? `Terminal · ${machineLabel}`
          : drawer === 'branches'
            ? 'Branches & Pull Requests'
            : `Workspace · ${projectTitle || 'Session'}`}
      </span>
      <button
        type="button"
        onClick={onClose}
        className="rounded px-1.5 py-0.5 text-[#a1a1aa] hover:bg-white/10 hover:text-white"
      >
        Close
      </button>
    </div>
    {drawer === 'terminal' ? (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[#a1a1aa]">
          Computer <strong className="text-[#f4f4f5]">{machineLabel}</strong> · Session{' '}
          <code className="rounded bg-white/10 px-1 py-0.5 text-[11px]">{threadId.slice(0, 12)}</code>
        </span>
        <div className="flex items-center gap-2">
          {onOpenComputer ? (
            <button
              type="button"
              onClick={onOpenComputer}
              className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 font-medium text-white hover:bg-white/10"
            >
              Open computer
            </button>
          ) : null}
          {onOpenExternal ? (
            <button
              type="button"
              onClick={onOpenExternal}
              className="rounded-lg bg-white/15 px-2.5 py-1 font-medium text-white hover:bg-white/20"
            >
              Open in T3 Code
            </button>
          ) : null}
        </div>
      </div>
    ) : null}
    {drawer === 'branches' ? (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-[#f4f4f5]">
            {branch || 'Default branch'}
          </span>
          {branch ? (
            <button
              type="button"
              onClick={() => onCopy('branch', branch)}
              className="rounded px-1.5 py-0.5 text-[#a1a1aa] hover:bg-white/10 hover:text-white"
            >
              {copiedId === 'branch' ? 'Copied' : 'Copy'}
            </button>
          ) : null}
          {pullRequestCount > 0 ? (
            <span className="font-medium text-[#34d399]">
              {pullRequestCount} {pullRequestCount === 1 ? 'PR' : 'PRs'}
            </span>
          ) : (
            <span className="text-[#71717a]">No open PRs reported</span>
          )}
        </div>
        {onOpenExternal ? (
          <button
            type="button"
            onClick={onOpenExternal}
            className="rounded-lg bg-white/15 px-2.5 py-1 font-medium text-white hover:bg-white/20"
          >
            Inspect diff in T3
          </button>
        ) : null}
      </div>
    ) : null}
    {drawer === 'folder' ? (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-[#f4f4f5]">{projectTitle || 'Local T3 workspace'}</span>
          <span className="text-[#71717a]">on {machineLabel}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onCopy('thread-id', threadId)}
            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[#d4d4d8] hover:bg-white/10"
          >
            {copiedId === 'thread-id' ? 'ID copied' : 'Copy thread ID'}
          </button>
          {onOpenExternal ? (
            <button
              type="button"
              onClick={onOpenExternal}
              className="rounded-lg bg-white/15 px-2.5 py-1 font-medium text-white hover:bg-white/20"
            >
              Open files in T3
            </button>
          ) : null}
        </div>
      </div>
    ) : null}
  </section>
)
