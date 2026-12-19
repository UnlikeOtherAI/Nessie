import type { Dispatch, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'

import { SwitchRow } from '../../shared/SwitchRow'
import type { TriggerFormState } from './trigger-config'
import type { TriggerReportPlacement } from './trigger-report-conversation'

/**
 * In the trigger editor, for a standing trigger set up in an agent's DM with
 * one person: where its updates will appear. Opened from one of that DM's
 * conversations, it offers to post there instead.
 */
export const TriggerReportConversation = ({ form, placement, setForm }: {
  form: TriggerFormState
  placement: TriggerReportPlacement
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}) => {
  const { t } = useTranslation('triggers')
  if (!placement.ownConversation) return null
  const here = placement.hereOffered && form.postHere === true
  return (
    <div className="grid gap-2" data-testid="trigger-report-conversation">
      <p className="text-sm text-[color:var(--tx2)]">{t(here ? 'editor.reportHere' : 'editor.reportOwn')}</p>
      {placement.hereOffered ? (
        <SwitchRow checked={here} label={t('editor.postHere')}
          onChange={(on) => setForm((current) => ({ ...current, postHere: on }))} />
      ) : null}
    </div>
  )
}
