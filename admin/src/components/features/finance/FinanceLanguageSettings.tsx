import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocalization } from '../../../providers/LocalizationProvider'
import { LanguageSelect } from '../../shared/LanguageSelect'
import { FormActions } from '../../shared/FormActions'
import { readTeamContentContext } from '../../../lib/team-content-context'

/** Only the edit is local. Save uses Nessie's existing language authority. */
export const FinanceLanguageSettings = ({ onReturn }: { onReturn: () => void }) => {
  const { language, setLanguage } = useLocalization()
  const [draft, setDraft] = useState(language)
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const { t: account } = useTranslation('accountMenu')
  const context = readTeamContentContext()
  return <form className="grid max-w-lg gap-4" onSubmit={event => {
    event.preventDefault()
    if (context.signal.aborted) return
    setLanguage(draft)
    onReturn()
  }}>
    <label className="grid gap-1.5 text-sm">{account('language')}
      <LanguageSelect value={draft} onChange={setDraft} className="admin-input" />
    </label>
    <p className="text-sm text-[color:var(--tx-muted)]">{t('languageHelp')}</p>
    <FormActions>
      <button type="button" className="admin-btn-secondary" onClick={onReturn}>{common('cancel')}</button>
      <button type="submit" className="admin-btn-primary">{common('save')}</button>
    </FormActions>
  </form>
}
