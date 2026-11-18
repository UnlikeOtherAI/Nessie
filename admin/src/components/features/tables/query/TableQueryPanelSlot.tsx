import { useTranslation } from 'react-i18next'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { Sheet } from '../../../overlays/Sheet'
import type { TableQueryPanelSlotProps } from '../page/slot-props'
import { AskPanel } from './ask/AskPanel'

/**
 * Ask a question: a panel above the grid that pushes it down, and on a phone
 * a full-height sheet with the question box first.
 * docs/plans/2026-11-17-team-databases/interface.md → "4. Ask a question", "Phones"
 */
export const TableQueryPanelSlot = ({ detail, onClose, onExportRows, open, state }: TableQueryPanelSlotProps) => {
  const { t } = useTranslation('tablesQuery')
  const phone = useNavigationLayout() === 'single'
  if (phone) {
    return (
      <Sheet onClose={onClose} open={open} side="right" size="md" title={t('ask.title')}>
        <div className="min-h-0 flex-1 overflow-y-auto bg-[color:var(--main)] p-4">
          {open ? <AskPanel detail={detail} onClose={onClose} onExportRows={onExportRows} onShowRows={onClose}
            state={state} /> : null}
        </div>
      </Sheet>
    )
  }
  if (!open) return null
  return (
    <div className="max-h-[55vh] shrink-0 overflow-y-auto rounded-[var(--surface-radius)] border
      border-[color:var(--sep)] bg-[color:var(--panel)] p-4">
      <AskPanel detail={detail} onClose={onClose} onExportRows={onExportRows} state={state} />
    </div>
  )
}
