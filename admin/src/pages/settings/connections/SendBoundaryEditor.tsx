import { useState } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * The boundary a person writes for their assistant.
 *
 * Free text, judged by a model on every action — never parsed. A rule builder
 * with keyword fields could not honour a boundary written in one language about
 * calendar instructions in another, and that is the project's standing rule on intent.
 * The presets below are starter *text*, editable in place: they fill the box,
 * they are not rules.
 */

export const BOUNDARY_PRESETS = [
  { labelKey: 'routine', textKey: 'routineText' },
  { labelKey: 'exceptCommitments', textKey: 'exceptCommitmentsText' },
  { labelKey: 'scheduling', textKey: 'schedulingText' },
] as const

export const SendBoundaryEditor = ({
  value,
  onChange,
  onCommit,
  disabled = false,
}: {
  value: string
  onChange: (next: string) => void
  /** The note is final: the person left the box or picked a starter. */
  onCommit?: () => void
  disabled?: boolean
}) => {
  const { t } = useTranslation('settingsConnections')
  const [touched, setTouched] = useState(false)

  return (
    <div className="mt-2" data-testid="send-boundary-editor">
      <div className="flex flex-wrap gap-1.5">
        {BOUNDARY_PRESETS.map((preset) => (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={disabled}
            key={preset.labelKey}
            onClick={() => {
              setTouched(true)
              onChange(t(`boundary.${preset.textKey}`))
              onCommit?.()
            }}
            type="button"
          >
            {t(`boundary.${preset.labelKey}`)}
          </button>
        ))}
      </div>
      <textarea
        aria-label={t('boundary.ariaLabel')}
        className="admin-input mt-2 min-h-24 w-full"
        disabled={disabled}
        onBlur={onCommit}
        onChange={(event) => {
          setTouched(true)
          onChange(event.target.value)
        }}
        placeholder={t('boundary.placeholder')}
        value={value}
      />
      <p className="mt-1 text-xs leading-5 text-[color:var(--tx3)]">
        {t('boundary.help')}
      </p>
      {touched && value.trim().length === 0 ? (
        <p className="mt-1 text-xs text-[color:var(--danger-text)]">
          {t('boundary.emptyError')}
        </p>
      ) : null}
    </div>
  )
}
