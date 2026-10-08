import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FormActions } from '../../shared/FormActions'

/** The same footer on every number-setup step, including the reused application forms. */
export const WizardActions = ({ children, onBack, busy = false }: {
  children: ReactNode; onBack?: () => void; busy?: boolean
}) => {
  const { t } = useTranslation('sms')
  return <FormActions className="sticky bottom-0 border-t border-[color:var(--sep)] bg-[var(--panel)] py-3">
    {onBack && <button type="button" className="admin-button admin-button-secondary" disabled={busy}
      onClick={onBack}>{t('back')}</button>}
    {children}
  </FormActions>
}
