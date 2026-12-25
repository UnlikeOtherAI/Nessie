import { useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useMobileLayout } from '../../../navigation/mobile-shell'
import { Popover } from '../../overlays/Popover'
import { Dialog } from '../../shared/Dialog'
import { ScreenHeader, type ScreenHeaderProps } from '../../shared/ScreenHeader'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'

type Props = ScreenHeaderProps & {
  filters: ReactNode | ((close: () => void) => ReactNode)
  count: number
  onClear?: () => void
}

export function FinanceFilterHeader({ filters, count, onClear, actions = [], ...header }: Props) {
  const { t } = useTranslation(['financeHelp', 'operations', 'common'])
  const mobile = useMobileLayout()
  const anchor = useRef<HTMLButtonElement>(null)
  const [panel, setPanel] = useState<'anchored' | 'dialog' | null>(null)
  const popupId = useId()
  const close = () => setPanel(null)
  const label = t('financeHelp:terms.filters')
  const action: PageHeaderAction = {
    id: 'finance-filters', icon: 'filter', label, title: count ? `${label} (${count})` : label,
    priority: 110, collapse: 'never', compact: true, badge: count, selected: count > 0,
    buttonRef: anchor, dialogPopup: { id: popupId, open: panel === 'anchored' },
    onSelect: () => setPanel(current => current ? null : anchor.current ? 'anchored' : 'dialog'),
  }
  const content = <div className="grid min-w-0 gap-3" data-nessie-private>
    {typeof filters === 'function' ? filters(close) : filters}
    <div className="flex flex-wrap justify-end gap-2">
      {count > 0 && onClear && <button type="button" className="admin-button admin-button-secondary"
        onClick={onClear}>{t('operations:audit.clearFilters')}</button>}
      {panel === 'anchored' && <button type="button" className="admin-button admin-button-secondary"
        onClick={() => { close(); anchor.current?.focus() }}>{t('common:close')}</button>}
    </div>
  </div>
  // Let the shared header move even the plus button into More if the title would be squeezed out.
  const buttons = mobile ? actions.map(item => item.primary && item.icon
    ? { ...item, compact: true, primary: actions.length === 1 || item.collapse === 'never' }
    : item) : actions
  return <>
    <ScreenHeader {...header} leading={mobile ? undefined : header.leading}
      actions={filters ? [action, ...buttons] : buttons} />
    {filters && (panel === 'dialog'
      ? <Dialog open title={label} onClose={close}>{content}</Dialog>
      : <Popover focusOnOpen id={popupId} anchorRef={anchor} label={label} role="dialog" open={panel === 'anchored'} onClose={close}
        placement="bottom-end" className="w-[min(23rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-4 shadow-lg">
        <h2 className="mb-3 text-base font-semibold">{label}</h2>
        {content}
      </Popover>)}
  </>
}
