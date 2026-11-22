import { AutoField, FieldLabel, type CustomFieldRender } from '@puckeditor/core'

type Option = { label: string; value: boolean | number | string | undefined }

/** Up to this many choices are buttons side by side; more are a list to open. */
const BUTTONS = 4

/**
 * One of a list, from Puck's own radio or select. A setting nobody has chosen
 * shows `fallback`, what the email draws then, so the field never looks
 * empty; choosing it stores it.
 */
export const choiceField = (options: readonly Option[], fallback?: boolean | number | string):
  CustomFieldRender<unknown> => {
  const ChoiceField: CustomFieldRender<unknown> = ({ field, id, onChange, readOnly, value }) => (
    <FieldLabel el="div" label={field.label ?? ''} readOnly={readOnly}>
      <AutoField
        field={{ options: [...options], type: options.length > BUTTONS ? 'select' : 'radio' }}
        id={id}
        onChange={onChange}
        readOnly={readOnly}
        value={value ?? fallback}
      />
    </FieldLabel>
  )
  return ChoiceField
}
