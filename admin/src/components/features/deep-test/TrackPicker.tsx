import { useTranslation } from 'react-i18next'

import { Checkbox } from '../../primitives/Checkbox'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { REVIEW_TRACKS, type ReviewPartKind } from '../../../lib/deep-test-model'

export type TrackPickerValue = {
  changedSince: string
  decepticonApproveRoe: string
  decepticonInstruction: string
  decepticonTarget: string
  decepticonWorkspace: string
  scopeMode: 'full' | 'partial'
  tracks: ReviewPartKind[]
}

export const defaultTrackPickerValue = (
  tracks: readonly ReviewPartKind[] = ['security'],
  decepticonTarget?: string | null,
): TrackPickerValue => ({
  changedSince: 'main',
  decepticonApproveRoe: '',
  decepticonInstruction: '',
  decepticonTarget: decepticonTarget ?? '',
  decepticonWorkspace: '',
  scopeMode: 'full',
  tracks: tracks.length ? [...tracks] : ['security'],
})

/** Whether these can be sent: at least one track, and what "changed since" means when only changes are read. */
export const trackPickerReady = (value: TrackPickerValue): boolean =>
  value.tracks.length > 0 && (value.scopeMode === 'full' || value.changedSince.trim().length > 0)

export const toReviewLaunchConfig = (value: TrackPickerValue) => {
  const hasDecepticon = value.tracks.includes('decepticon')
  const decepticon = hasDecepticon
    ? {
        ...(value.decepticonTarget.trim() ? { target: value.decepticonTarget.trim() } : {}),
        ...(value.decepticonWorkspace.trim() ? { workspace: value.decepticonWorkspace.trim() } : {}),
        ...(value.decepticonInstruction.trim() ? { instruction: value.decepticonInstruction.trim() } : {}),
        ...(value.decepticonApproveRoe.trim() ? { approveRoe: value.decepticonApproveRoe.trim() } : {}),
      }
    : undefined
  return {
    tracks: value.tracks,
    ...(decepticon && Object.keys(decepticon).length ? { decepticon } : {}),
    ...(value.scopeMode === 'partial' && value.changedSince.trim()
      ? { scope: { changedSince: value.changedSince.trim() } }
      : {}),
  }
}

/** Whether a review reads all of the code or only what changed since a commit or branch. */
export const ScopePicker = ({ disabled = false, onChange, value }: {
  disabled?: boolean
  onChange: (next: TrackPickerValue) => void
  value: TrackPickerValue
}) => {
  const { t } = useTranslation('deepTest')
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-testid="deep-test-scope">
      <FormField label={t('tracks.scopeMode')}>
        <Select disabled={disabled} onChange={(e) => onChange({ ...value, scopeMode: e.target.value as 'full' | 'partial' })}
          value={value.scopeMode}>
          <option value="full">{t('tracks.scopeFull')}</option>
          <option value="partial">{t('tracks.scopePartial')}</option>
        </Select>
      </FormField>
      {value.scopeMode === 'partial' ? (
        <FormField label={t('tracks.changedSince')} required>
          <Input disabled={disabled} mono onChange={(e) => onChange({ ...value, changedSince: e.target.value })}
            value={value.changedSince} />
        </FormField>
      ) : null}
    </div>
  )
}

export const TrackPicker = ({
  disabled = false,
  onChange,
  value,
}: {
  disabled?: boolean
  onChange: (next: TrackPickerValue) => void
  value: TrackPickerValue
}) => {
  const { t } = useTranslation('deepTest')

  const toggleTrack = (track: ReviewPartKind, checked: boolean) => {
    const next = checked
      ? [...new Set([...value.tracks, track])]
      : value.tracks.filter((item) => item !== track)
    onChange({ ...value, tracks: next })
  }

  return (
    <div className="grid gap-4" data-testid="deep-test-track-picker">
      <div className="grid gap-2">
        <span className="text-sm font-medium text-[color:var(--tx)]">{t('tracks.pickerTitle')}</span>
        <p className="text-xs text-[color:var(--tx3)]">{t('tracks.pickerHelp')}</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {REVIEW_TRACKS.map((track) => {
            const selected = value.tracks.includes(track)
            return (
              <div
                key={track}
                className={`rounded-lg border px-3 py-2.5 transition-colors ${
                  selected
                    ? 'border-[color:var(--accent)] bg-[color:var(--overlay)]'
                    : 'border-[color:var(--sep)]'
                }`}
              >
                <Checkbox
                  checked={selected}
                  disabled={disabled}
                  label={t(`tracks.${track}.label`)}
                  onChange={(checked) => toggleTrack(track, checked)}
                />
                <p className="mt-1 pl-6 text-xs text-[color:var(--tx3)]">
                  {t(`tracks.${track}.description`)}
                </p>
              </div>
            )
          })}
        </div>
        {value.tracks.length === 0 ? (
          <p className="text-xs text-[color:var(--danger)]">{t('tracks.atLeastOne')}</p>
        ) : null}
      </div>

      {value.tracks.includes('decepticon') ? (
        <div className="grid gap-3 rounded-lg border border-[color:var(--sep)] p-3" data-testid="deep-test-decepticon-fields">
          <div className="grid gap-0.5">
            <span className="text-sm font-medium text-[color:var(--tx)]">{t('tracks.decepticon.configTitle')}</span>
            <span className="text-xs text-[color:var(--tx3)]">{t('tracks.decepticon.configHelp')}</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t('tracks.decepticon.target')}>
              <Input
                disabled={disabled}
                onChange={(e) => onChange({ ...value, decepticonTarget: e.target.value })}
                placeholder="https://staging.example.com"
                value={value.decepticonTarget}
              />
            </FormField>
            <FormField label={t('tracks.decepticon.workspace')}>
              <Input
                disabled={disabled}
                mono
                onChange={(e) => onChange({ ...value, decepticonWorkspace: e.target.value })}
                placeholder="/workspaces/engagement"
                value={value.decepticonWorkspace}
              />
            </FormField>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t('tracks.decepticon.instruction')}>
              <Input
                disabled={disabled}
                onChange={(e) => onChange({ ...value, decepticonInstruction: e.target.value })}
                placeholder={t('tracks.decepticon.instructionPlaceholder')}
                value={value.decepticonInstruction}
              />
            </FormField>
            <FormField label={t('tracks.decepticon.approveRoe')}>
              <Input
                disabled={disabled}
                mono
                onChange={(e) => onChange({ ...value, decepticonApproveRoe: e.target.value })}
                value={value.decepticonApproveRoe}
              />
            </FormField>
          </div>
        </div>
      ) : null}

      <ScopePicker disabled={disabled} onChange={onChange} value={value} />
    </div>
  )
}
