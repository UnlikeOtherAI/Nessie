import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { FormActions } from '../../shared/FormActions'

/** The same footer on every number-setup step, including the reused application forms. */
export const WizardFooter = createContext<HTMLDivElement | null | undefined>(undefined)

export const WizardActions = ({ children, onBack, busy = false, active = true, beforeActions }: {
  children: ReactNode; onBack?: () => void; busy?: boolean; active?: boolean; beforeActions?: ReactNode
}) => {
  const { t } = useTranslation('sms')
  const footer = useContext(WizardFooter)
  if (!active || footer === null) return null
  const actions = <div aria-busy={busy}>
    {beforeActions}
    {busy && <p role="status" className="pt-2 text-sm text-[color:var(--tx2)]">{t('saving')}</p>}
    <FormActions className="border-t border-[color:var(--sep)] pt-3 [&>div]:min-w-0 [&>div]:flex-wrap [&>div]:justify-end">
    {onBack && <button type="button" className="admin-button admin-button-secondary" disabled={busy}
      onClick={onBack}>{t('back')}</button>}
    {children}
    </FormActions>
  </div>
  return footer ? createPortal(actions, footer) : actions
}
