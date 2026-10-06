import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { Icon } from '../../primitives/icons'
import { PageHeaderActionMenu } from '../../shared/PageHeaderActionMenu'
import type { PageHeaderMenuAction } from '../../shared/page-header-action-types'
import { pageHeaderRenderProps } from '../../shared/screen-bar-actions'

/**
 * An empty canvas says what to do and offers the way to do it right there:
 * the same Add step menu the header holds, opened from a button in the
 * middle of the floor, so a first step never means hunting for a control.
 */
export const WorkflowCanvasEmptyState = ({ stepMenu }: { stepMenu: PageHeaderMenuAction }) => {
  const { t } = useTranslation('workflows')
  const navigate = useNavigate()
  const anchorRef = useRef<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(false)
  const rendered = pageHeaderRenderProps([stepMenu], (href) => void navigate(href))

  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6">
      <div className="pointer-events-auto flex max-w-sm flex-col items-center text-center">
        <p className="text-sm font-semibold text-[var(--ink)]">{t('emptyTitle')}</p>
        <p className="mt-1.5 text-xs leading-5 text-[var(--muted)]">{t('emptyHelp')}</p>
        <button
          ref={anchorRef}
          aria-expanded={open}
          aria-haspopup="menu"
          className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-sm font-medium text-[var(--on-accent)] hover:bg-[var(--accent-hover)]"
          data-testid="workflow-empty-add-step"
          onClick={() => setOpen((current) => !current)}
          type="button"
        >
          <Icon name="plus" size="sm" />
          {t('addStep')}
        </button>
        <PageHeaderActionMenu
          actions={rendered.items}
          anchorRef={anchorRef}
          label={t('addStep')}
          onClose={() => setOpen(false)}
          onSelect={(id, itemId) => {
            rendered.handlers[id]?.(itemId)
            setOpen(false)
          }}
          open={open}
          placement="bottom-start"
        />
      </div>
    </div>
  )
}
