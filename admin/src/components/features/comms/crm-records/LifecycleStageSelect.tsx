import { useOverlayOwner } from '../../../overlays/overlay-owner'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isLifecycleField, type CrmField, type CrmObject } from '@nessie/schemas'
import { Select } from '../../../shared/FormControls'
import { LifecycleStageEditor } from './LifecycleStageEditor'

/** Choosing a stage and editing the team's stages share one in-context control. */
export const LifecycleStageSelect = ({ value, onChange, options, emptyLabel, disabled, schema, variant = 'field' }: {
  value: string; onChange: (value: string) => void; options: CrmField['options']; emptyLabel: string
  disabled?: boolean; schema?: CrmObject; variant?: 'field' | 'filter'
}) => {
  const { t } = useTranslation('commsCrm')
  const overlayOwner = useOverlayOwner()
  // The stages being edited keep the schema they were opened with: each save
  // moves the CRM's versions on and refetches it, and the editor must not
  // vanish or restart while that read is in flight.
  const [editing, setEditing] = useState<{ schema: CrmObject; field: CrmField } | null>(null)
  const field = schema?.fields.find((item) => isLifecycleField(item.key) && item.type === 'select')
  const label = (name: string) => variant === 'filter' ? t('contacts.chips.stage', { name }) : name
  const canEdit = !overlayOwner && schema?.canConfigure && field && field.config?.optionsEditable !== false
  return (
    <>
      <Select aria-label={t('lifecycle.label')} disabled={disabled}
        size={variant === 'filter' ? 'compact' : 'default'}
        value={value} onChange={(event) => {
        if (event.target.value === '__edit_lifecycle__') setEditing(schema && field ? { schema, field } : null)
        else onChange(event.target.value)
      }}>
        <option value="">{emptyLabel}</option>
        {value && !options.some((option) => option.value === value)
          ? <option value={value}>{label(value)}</option> : null}
        {options.map((option) => <option key={option.value} value={option.value}>{label(option.label)}</option>)}
        {canEdit ? <option value="__edit_lifecycle__">{t('lifecycle.editOption')}</option> : null}
      </Select>
      {editing ? <LifecycleStageEditor field={editing.field} onClose={() => setEditing(null)}
        schema={editing.schema} /> : null}
    </>
  )
}
