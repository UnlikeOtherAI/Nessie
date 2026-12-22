import { useEffect, useState } from 'react'
import { SUPERVISION_AGE_BANDS, type SupervisionAgeBand } from '@nessie/schemas'

import { useMemberSupervision, useUpdateMemberSupervision } from '../../../facades/supervision/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Select } from '../../shared/FormControls'
import { SaveStatus } from '../../shared/SaveStatus'
import { SwitchRow } from '../../shared/SwitchRow'
import { useAutosave } from '../../../hooks/useAutosave'
import { useSupervisionCopy } from './supervision-copy'

type Choice = { supervised: boolean; ageBand: SupervisionAgeBand | null }

type SupervisionPanelProps = {
  /** The member's local user id; null for somebody who has never signed in. */
  userId: string | null
  name: string
  /**
   * Opens the reader for this member; the roster closes this dialog first.
   * Absent where the reader is already on the same page (the family's child page).
   */
  onReadConversations?: () => void
}

/**
 * Admin › People › a member › Supervision (docs/standards/member-supervision.md).
 * The switch saves when it is pressed, like every switch; the age saves when
 * it is chosen. The server decides who may be supervised, and when it refuses
 * the controls stay on screen, greyed, with its reason. Its words follow the
 * team's interface (`useSupervisionCopy`): the family's Parents section places
 * the same panel on a child's page.
 */
export function useSupervisionPanel(userId: string | null) {
  const { copy: t, ready } = useSupervisionCopy()
  const supervision = useMemberSupervision(userId)
  const update = useUpdateMemberSupervision(userId ?? '')
  const [saveError, setSaveError] = useState<string | null>(null)
  // What was just pressed, shown until the server's answer replaces it.
  const [pressed, setPressed] = useState<Choice | null>(null)
  const autosave = useAutosave<Choice>(
    async (patch) => { await update.mutateAsync(patch) },
    (_patch, caught) => {
      setPressed(null)
      setSaveError(formErrorMessage(caught, t('saveFailed')))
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

  return { t, ready, supervision, saveError, autosave, refusal, supervised, ageBand, disabled, save }
}

export const SupervisionPanel = ({ userId, name, onReadConversations }: SupervisionPanelProps) => {
  const { t, ready, supervision, saveError, autosave, refusal, supervised, ageBand, disabled, save } =
    useSupervisionPanel(
    userId,
  )
  if (!ready) return null
  return (
    <section className="space-y-3 border-t border-[color:var(--sep)] pt-4" data-testid="member-supervision">
      <h3 className="text-sm font-medium text-[color:var(--tx)]">{t('title')}</h3>
      {supervision.isError ? (
        <p className="text-xs text-[color:var(--danger-text)]">{t('loadFailed')}</p>
      ) : null}
      <SwitchRow
        checked={supervised}
        description={t('description', { name })}
        disabled={disabled}
        label={t('switch')}
        onChange={(checked) => save({ supervised: checked, ageBand: checked ? ageBand : null })}
      />
      <SaveStatus error={saveError} onRetry={autosave.retry} state={autosave.state} />
      {refusal ? (
        <p className="text-xs text-[color:var(--tx3)]" data-testid="member-supervision-refusal">
          {t(`refusal.${refusal}`, { name })}
        </p>
      ) : null}
      {supervised && !refusal ? (
        <>
          <div className="space-y-1">
            <label className="block text-sm font-medium text-[color:var(--tx)]" htmlFor="member-supervision-age">
              {t('ageBand')}
            </label>
            <Select
              id="member-supervision-age"
              onChange={(event) => save({
                supervised: true,
                ageBand: (event.target.value || null) as SupervisionAgeBand | null,
              })}
              value={ageBand ?? ''}
            >
              <option value="">{t('ageBandNone')}</option>
              {SUPERVISION_AGE_BANDS.map((band) => (
                <option key={band} value={band}>{t(`ageBands.${band}`)}</option>
              ))}
            </Select>
            <p className="text-xs text-[color:var(--tx3)]">{t('ageBandHint')}</p>
          </div>
          {onReadConversations ? (
            <button className="admin-button admin-button-secondary" data-testid="member-supervision-read"
              onClick={onReadConversations} type="button">
              {t('read')}
            </button>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
