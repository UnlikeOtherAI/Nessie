import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * A panel that slides in beside the content rather than over it.
 *
 * `AddWidgetPanel` and `DashboardVersionsPanel` are the same shell written
 * twice — same width, same header row, same scroll body, same close glyph —
 * so this is that shell, once.
 *
 * It is **not** a dialog and must not become one. It does not trap focus,
 * because the content beside it stays live and usable; that is the whole
 * reason a surface reaches for a side panel instead of `Dialog`. A panel that
 * blocks the page behind it is a dialog, and `Dialog` already exists.
 */

type SidePanelProps = {
  footer?: ReactNode
  children: ReactNode
  className?: string
  onClose: () => void
  title: string
}

export const SidePanel = ({ children, className, footer, onClose, title }: SidePanelProps) => {
  const { t } = useTranslation('common')
  return (
  <aside
    aria-label={title}
    className={[
      // Full width where it stands alone — as a `NestedStage` layer on the
      // single-column layout, where the panel *is* the screen — and the fixed
      // column beside the content everywhere else (docs/navigation/overview.md §6).
      'flex h-full min-h-0 w-full flex-col border-l border-[color:var(--sep)] bg-[color:var(--panel)] md:w-80',
      className ?? '',
    ]
      .filter(Boolean)
      .join(' ')}
  >
    <div className="flex items-center justify-between gap-2 border-b border-[color:var(--sep)] px-3 py-2.5">
      <h2 className="text-sm font-semibold text-[color:var(--tx)]">{title}</h2>
      <button
        aria-label={t('close')}
        className={[
          'flex h-7 w-7 items-center justify-center rounded text-[color:var(--tx3)]',
          'hover:bg-[color:var(--overlay)] hover:text-[color:var(--tx)]',
        ].join(' ')}
        onClick={onClose}
        type="button"
      >
        {/* The same 24-viewBox cross the dialog shell draws, so the two
            dismissals read as one gesture. */}
        <svg
          aria-hidden="true"
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          viewBox="0 0 24 24"
        >
          <path d="M6 18L18 6M6 6l12 12" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>

    <div className="min-h-0 flex-1 overflow-y-auto p-3">{children}</div>
    {footer ? <div className="shrink-0 px-3">{footer}</div> : null}
  </aside>
  )
}
