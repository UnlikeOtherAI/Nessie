import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { FormActions } from '../../shared/FormActions'

/** The same footer on every number-setup step, including the reused application forms. */
export const WizardFooter = createContext<HTMLDivElement | null | undefined>(undefined)

export const WizardActions = ({ children, onBack, busy = false, active = true }: {
  children: ReactNode; onBack?: () => void; busy?: boolean; active?: boolean
}) => {
  const { t } = useTranslation('sms')
  const footer = useContext(WizardFooter)
  if (!active || footer === null) return null
  const actions = <FormActions className="border-t border-[color:var(--sep)] pt-3 [&_button]:min-h-11">
    {onBack && <button type="button" className="admin-button admin-button-secondary" disabled={busy}
      onClick={onBack}>{t('back')}</button>}
    {children}
  </FormActions>
  return footer ? createPortal(actions, footer) : actions
}
