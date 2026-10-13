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
  const [editing, setEditing] = useState(false)
  const field = schema?.fields.find((item) => isLifecycleField(item.key) && item.type === 'select')
  const label = (name: string) => variant === 'filter' ? t('contacts.chips.stage', { name }) : name
  const canEdit = !overlayOwner && schema?.canConfigure && field && field.config?.optionsEditable !== false
  return (
    <>
      <Select aria-label={t('lifecycle.label')} disabled={disabled}
        size={variant === 'filter' ? 'compact' : 'default'}
        value={value} onChange={(event) => {
        if (event.target.value === '__edit_lifecycle__') setEditing(true)
        else onChange(event.target.value)
      }}>
        <option value="">{emptyLabel}</option>
        {value && !options.some((option) => option.value === value)
          ? <option value={value}>{label(value)}</option> : null}
        {options.map((option) => <option key={option.value} value={option.value}>{label(option.label)}</option>)}
        {canEdit ? <option value="__edit_lifecycle__">{t('lifecycle.editOption')}</option> : null}
      </Select>
      {editing && schema && field ? <LifecycleStageEditor field={field} key={`${schema.teamId}:${schema.authorityVersion}`}
        onClose={() => setEditing(false)} schema={schema} /> : null}
    </>
  )
}
