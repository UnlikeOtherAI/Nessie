import { FieldLabel, type CustomFieldRender } from '@puckeditor/core'

import { ColourField } from '../../../../../shared/ColourField'

/** One of the email's colours, in the builder's settings: the admin's own colour field under the block's label. */
export const ColorField: CustomFieldRender<string> = ({ field, onChange, value }) => (
  <FieldLabel el="div" label={field.label ?? ''}>
    <ColourField label={field.label ?? ''} onChange={onChange} value={value} />
  </FieldLabel>
)
