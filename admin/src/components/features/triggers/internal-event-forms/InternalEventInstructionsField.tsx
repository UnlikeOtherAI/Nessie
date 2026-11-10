import { useTranslation } from 'react-i18next'

import { fieldLabelClass } from '../trigger-config'
import { TriggerFieldError, triggerFieldErrorAria } from '../TriggerFieldParts'

/**
 * The standing instructions a catalogue event's trigger shows the agent in
 * every wake — `instructions.general` — as every event's form writes them.
 */

export const instructionsOf = (values: Record<string, unknown>): string => {
  const instructions = values['instructions']
  const general = instructions && typeof instructions === 'object'
    ? (instructions as Record<string, unknown>)['general']
    : undefined
  return typeof general === 'string' ? general : ''
}

/** The values with these instructions, or without any when the field is empty (the server refuses what it needs). */
export const withInstructions = (values: Record<string, unknown>, general: string): Record<string, unknown> => {
  const rest = Object.fromEntries(Object.entries(values).filter(([key]) => key !== 'instructions'))
  return general.trim() ? { ...rest, instructions: { general } } : rest
}

export const InternalEventInstructionsField = ({
  error,
  help,
  id,
  onChange,
  placeholder,
  rows,
  value,
}: {
  error?: string
  help?: string
  id: string
  onChange: (general: string) => void
  placeholder?: string
  rows?: number
  value: string
}) => {
  const { t } = useTranslation('triggers')
  return (
    <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor={id}>{t('fields.instructions')}</label>
      <textarea
        className="admin-input min-h-24"
        {...triggerFieldErrorAria('instructions', error)}
        id={id}
        placeholder={placeholder}
        rows={rows}
        onChange={(nextEvent) => onChange(nextEvent.target.value)}
        value={value}
      />
      <span className="text-xs text-[color:var(--tx3)]">{help ?? t('fields.instructionsHelp')}</span>
      <TriggerFieldError field="instructions" message={error} />
    </div>
  )
}
