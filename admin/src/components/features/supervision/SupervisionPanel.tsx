import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SUPERVISION_AGE_BANDS, type SupervisionAgeBand } from '@nessie/schemas'

import { useMemberSupervision, useUpdateMemberSupervision } from '../../../facades/supervision/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Select } from '../../shared/FormControls'
import { SaveStatus } from '../../shared/SaveStatus'
import { SwitchRow } from '../../shared/SwitchRow'
import { useAutosave } from '../../../hooks/useAutosave'

type Choice = { supervised: boolean; ageBand: SupervisionAgeBand | null }

type SupervisionPanelProps = {
  /** The member's local user id; null for somebody who has never signed in. */
  userId: string | null
  name: string
  /** Opens the reader for this member; the roster closes this dialog first. */
  onReadConversations: () => void
}

/**
 * Admin › People › a member › Supervision (docs/standards/member-supervision.md).
 * The switch saves when it is pressed, like every switch; the age saves when
 * it is chosen. The server decides who may be supervised, and when it refuses
 * the controls stay on screen, greyed, with its reason.
 */
export const SupervisionPanel = ({ userId, name, onReadConversations }: SupervisionPanelProps) => {
  const { t } = useTranslation('settings')
  const supervision = useMemberSupervision(userId)
  const update = useUpdateMemberSupervision(userId ?? '')
  const [saveError, setSaveError] = useState<string | null>(null)
  // What was just pressed, shown until the server's answer replaces it.
  const [pressed, setPressed] = useState<Choice | null>(null)
  const autosave = useAutosave<Choice>(
    async (patch) => { await update.mutateAsync(patch) },
    (_patch, caught) => {
      setPressed(null)
      setSaveError(formErrorMessage(caught, t('supervision.saveFailed')))
    },
  )

  const data = supervision.data
  useEffect(() => setPressed(null), [data?.supervised, data?.ageBand])
  const refusal = !userId ? 'not_signed_in' : data?.refusal
  const supervised = (pressed ?? data)?.supervised === true
  const ageBand = (pressed ?? data)?.ageBand ?? null
  const disabled = !data || refusal !== undefined

  const save = (next: Choice) => {
    setSaveError(null)
    setPressed(next)
    autosave.save(next)
  }

  return (
    <section className="space-y-3 border-t border-[color:var(--sep)] pt-4" data-testid="member-supervision">
      <h3 className="text-sm font-medium text-[color:var(--tx)]">{t('supervision.title')}</h3>
      {supervision.isError ? (
        <p className="text-xs text-[color:var(--danger-text)]">{t('supervision.loadFailed')}</p>
      ) : null}
      <SwitchRow
        checked={supervised}
        description={t('supervision.description', { name })}
        disabled={disabled}
        label={t('supervision.switch')}
        onChange={(checked) => save({ supervised: checked, ageBand: checked ? ageBand : null })}
      />
      {refusal ? (
        <p className="text-xs text-[color:var(--tx3)]" data-testid="member-supervision-refusal">
          {t(`supervision.refusal.${refusal}`, { name })}
        </p>
      ) : null}
      {supervised && !refusal ? (
        <>
          <div className="space-y-1">
            <label className="block text-sm font-medium text-[color:var(--tx)]" htmlFor="member-supervision-age">
              {t('supervision.ageBand')}
            </label>
            <Select
              id="member-supervision-age"
              onChange={(event) => save({
                supervised: true,
                ageBand: (event.target.value || null) as SupervisionAgeBand | null,
              })}
              value={ageBand ?? ''}
            >
              <option value="">{t('supervision.ageBandNone')}</option>
              {SUPERVISION_AGE_BANDS.map((band) => (
                <option key={band} value={band}>{t(`supervision.ageBands.${band}`)}</option>
              ))}
            </Select>
            <p className="text-xs text-[color:var(--tx3)]">{t('supervision.ageBandHint')}</p>
          </div>
          <button className="admin-button admin-button-secondary" data-testid="member-supervision-read"
            onClick={onReadConversations} type="button">
            {t('supervision.read')}
          </button>
        </>
      ) : null}
      <SaveStatus error={saveError} onRetry={autosave.retry} state={autosave.state} />
    </section>
  )
}
