import { useState } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * The boundary a person writes for their assistant.
 *
 * Free text, judged by a model on every action — never parsed. A rule builder
 * with keyword fields could not honour a boundary written in one language about
 * mail written in another, and that is the project's standing rule on intent.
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
  disabled = false,
}: {
  value: string
  onChange: (next: string) => void
  disabled?: boolean
}) => {
  const { t } = useTranslation('settingsConnections')
  const [touched, setTouched] = useState(false)

  return (
    <div className="mt-2" data-testid="send-boundary-editor">
      <div className="flex flex-wrap gap-1.5">
        {BOUNDARY_PRESETS.map((preset) => (
          <button
            className="rounded border border-[color:var(--sep)] px-2 py-1 text-[11px] text-[color:var(--tx2)]"
            disabled={disabled}
            key={preset.labelKey}
            onClick={() => {
              setTouched(true)
              onChange(t(`boundary.${preset.textKey}`))
            }}
            type="button"
          >
            {t(`boundary.${preset.labelKey}`)}
          </button>
        ))}
      </div>
      <textarea
        aria-label={t('boundary.ariaLabel')}
        className="mt-2 h-24 w-full rounded border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] p-2 text-xs leading-5 text-[color:var(--tx)]"
        disabled={disabled}
        onChange={(event) => {
          setTouched(true)
          onChange(event.target.value)
        }}
        placeholder={t('boundary.placeholder')}
        value={value}
      />
      <p className="mt-1 text-[11px] leading-4 text-[color:var(--tx3)]">
        {t('boundary.help')}
      </p>
      {touched && value.trim().length === 0 ? (
        <p className="mt-1 text-[11px] text-[color:var(--danger-text)]">
          {t('boundary.emptyError')}
        </p>
      ) : null}
    </div>
  )
}
