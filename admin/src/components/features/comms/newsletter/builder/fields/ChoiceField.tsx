import { AutoField, FieldLabel, type CustomFieldRender } from '@puckeditor/core'

type Value = boolean | number | string | undefined
type Option<Choice extends Value> = { label: string; value: Choice }

/** Up to this many choices are buttons side by side; more are a list to open. */
const BUTTONS = 4

/**
 * One of a list, from Puck's own radio or select. A setting nobody has chosen
 * shows `fallback`, what the email draws then, so the field never looks
 * empty; choosing it stores it.
 */
export const choiceField = <Choice extends Value>(options: ReadonlyArray<Option<Choice>>, fallback?: Choice):
  CustomFieldRender<Choice | undefined> => {
  const ChoiceField: CustomFieldRender<Choice | undefined> = ({ field, id, onChange, readOnly, value }) => (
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
