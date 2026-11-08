import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { Dialog } from '../../shared/Dialog'
import { HelpRail } from '../../shared/HelpRail'
import { Sheet } from '../../overlays/Sheet'
import { Icon } from '../../primitives/icons'
import { useSiteAgentDrawer } from '../../../providers/site-agent-context'
import { publishScreenTitle, retireScreenTitle } from '../../../navigation/screen'

/** The ordinary Dialog and shared Help owner; the form and commands belong to FinanceMockScreen. */
export const FinanceTaskDialog = ({ title, screenId, children, footer, help, onClose, dismissLabel, dismissId }: {
  title: string; screenId: string; children: ReactNode; footer?: ReactNode; help?: ReactNode; onClose: () => void
  dismissLabel?: string; dismissId?: string
}) => {
  const { t } = useTranslation('common')
  const agent = useSiteAgentDrawer()
  const path = useLocation().pathname
  const [helpOpen, setHelpOpen] = useState(false)
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    publishScreenTitle(path, title)
    return () => retireScreenTitle(path, title)
  }, [path, title])
  const helpButton = agent?.enabled || help ? <button className="admin-button admin-button-secondary min-h-11 !px-3"
    aria-label={t(agent?.enabled ? 'siteAgent.chat' : 'helpRail.show')} type="button"
    onClick={() => agent?.enabled ? agent.show(help ? agent.mode : 'chat') : setHelpOpen(true)}>
    <Icon name="circleHelp" size="sm" /></button> : null
  return <Dialog open size="lg" title={title} onClose={onClose} headerActions={helpButton}
    initialFocusRef={close} footer={<div className="flex flex-wrap items-center justify-end gap-2">
      <button className="admin-button admin-button-secondary min-h-11" type="button" ref={close}
        data-finance-node={dismissId} onClick={onClose}>{dismissLabel ?? t('cancel')}</button>{footer}</div>}>
    <div data-finance-screen={screenId} data-finance-task className="grid min-w-0 gap-3 py-3">{children}</div>
    {agent?.enabled && help ? <div hidden data-nessie-site-agent-ignore>
      <HelpRail id={`${path}-task-help`} onClose={() => agent.suspend?.()}>{help}</HelpRail>
    </div> : null}
    {!agent?.enabled && help ? <Sheet open={helpOpen} onClose={() => setHelpOpen(false)} side="right"
      title={t('helpRail.title')} size="sm"><div className="h-full overflow-y-auto p-5">
        <HelpRail id={`${screenId}-task-help`} onClose={() => setHelpOpen(false)}>{help}</HelpRail>
      </div></Sheet> : null}
  </Dialog>
}
