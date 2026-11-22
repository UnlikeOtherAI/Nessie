import { useTranslation } from 'react-i18next'
import { FieldLabel, createUsePuck, type CustomFieldRender } from '@puckeditor/core'

import { ColourField } from '../../../../../shared/ColourField'

const usePuck = createUsePuck()

/** One of the email's colours, in the builder's settings: the admin's own colour field under the block's label. */
export const ColorField: CustomFieldRender<string> = ({ field, onChange, value }) => (
  <FieldLabel el="div" label={field.label ?? ''}>
    <ColourField label={field.label ?? ''} onChange={onChange} value={value} />
  </FieldLabel>
)

/** The card the email is written on: white until a colour is chosen. */
export const CardColorField: CustomFieldRender<string | undefined> = ({ field, onChange, value }) => (
  <FieldLabel el="div" label={field.label ?? ''}>
    <ColourField label={field.label ?? ''} onChange={onChange} value={value ?? '#ffffff'} />
  </FieldLabel>
)

/**
 * A colour a block may have of its own. Left automatic, the block takes the
 * colour that reads where it sits, as the sent email works it out; a colour
 * starts from the email's accent and can always go back to automatic.
 */
export const AutomaticColorField: CustomFieldRender<string | undefined> = ({ field, onChange, readOnly, value }) => {
  const { t } = useTranslation('commsNewsletter')
  const accent = usePuck((puck) => String(puck.appState.data.root.props?.accentColor ?? '#4f46e5'))
  return (
    <FieldLabel el="div" label={field.label ?? ''} readOnly={readOnly}>
      {value ? (
        <div className="grid gap-1.5">
          <ColourField disabled={readOnly} label={field.label ?? ''} onChange={onChange} value={value} />
          <button className="justify-self-start text-xs text-[color:var(--lnk)] hover:underline" disabled={readOnly}
            onClick={() => onChange(undefined)} type="button">
            {t('builder.colour.useAutomatic')}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-[color:var(--tx3)]">{t('builder.colour.automatic')}</span>
          <button className="admin-button admin-button-secondary admin-button-compact" disabled={readOnly}
            onClick={() => onChange(accent)} type="button">
            {t('builder.colour.choose')}
          </button>
        </div>
      )}
    </FieldLabel>
  )
}
