import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CrmFieldDefinitionSchema, LIFECYCLE_STAGE_ICONS, type CrmField, type CrmObject } from '@nessie/schemas'
import { useCrmAction } from '../../../../facades/comms-crm/records'
import { Popover } from '../../../overlays/Popover'
import { Dialog } from '../../../shared/Dialog'
import { Input } from '../../../shared/FormControls'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { LifecycleStageMark } from '../LifecycleStageMark'
import { CrmMutationFeedback } from './CrmMutationFeedback'

type Option = CrmField['options'][number]

/**
 * One stage, one row: its mark (which opens the icon choices), its name
 * (which becomes a text field when pressed), its colour swatch (the OS colour
 * picker) and Remove. Until a stage has a colour of its own the swatch shows
 * the one its mark is drawn in.
 */
const StageRow = ({ option, onChange, onRemove, disabled }: {
  option: Option; onChange: (option: Option) => void; onRemove: () => void; disabled: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const [editing, setEditing] = useState(false)
  const [iconsOpen, setIconsOpen] = useState(false)
  const anchorRef = useRef<HTMLButtonElement>(null)
  const [colour, setColour] = useState(option.color)
  useEffect(() => {
    if (option.color) { setColour(option.color); return }
    const mark = anchorRef.current?.querySelector('.clients-lifecycle-icon')
    if (!mark) return
    const channels = getComputedStyle(mark).color.match(/\d+/g)?.slice(0, 3)
    if (channels?.length === 3) {
      setColour(`#${channels.map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}`)
    }
  }, [option.color, option.value])
  return (
    <div className="grid min-w-0 grid-cols-[44px_minmax(0,1fr)_44px_44px] items-center gap-2 border-b border-[var(--sep)] py-3">
      <button aria-label={t('lifecycle.iconFor', { name: option.label })} aria-expanded={iconsOpen}
        aria-haspopup="dialog" className="admin-button admin-button-secondary h-11 w-11 p-0" disabled={disabled}
        onClick={() => setIconsOpen(true)} ref={anchorRef} type="button">
        <LifecycleStageMark stage={{ ...option, key: option.value }} />
      </button>
      {editing ? <Input autoFocus aria-label={t('lifecycle.name')} disabled={disabled} maxLength={120}
        onBlur={() => setEditing(false)} onChange={(event) => onChange({ ...option, label: event.target.value })}
        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); setEditing(false) } }}
        required value={option.label} />
        : <button className="min-h-11 min-w-0 truncate text-left text-sm text-[var(--tx)]" disabled={disabled}
          onClick={() => setEditing(true)} type="button">{option.label || t('lifecycle.newName')}</button>}
      {colour ? (
        <input aria-label={t('lifecycle.colourFor', { name: option.label || t('lifecycle.newName') })}
          className="admin-input admin-input-colour justify-self-center" disabled={disabled}
          onChange={(event) => onChange({ ...option, color: event.target.value.toLowerCase() })}
          type="color" value={colour} />
      ) : <span aria-hidden="true" />}
      <button aria-label={t('lifecycle.remove', { name: option.label })}
        className="admin-button admin-button-secondary h-11 w-11 p-0" disabled={disabled} onClick={onRemove} type="button">
        <Icon name="trash" />
      </button>
      <Popover anchorRef={anchorRef} className="rounded-lg border border-[var(--sep)] bg-[var(--panel)] p-2 shadow-lg"
        label={t('lifecycle.chooseIcon')} onClose={() => setIconsOpen(false)} open={iconsOpen} role="dialog">
        <div className="grid grid-cols-4 gap-1">
          {LIFECYCLE_STAGE_ICONS.map((icon) => <button aria-label={t(`lifecycle.icons.${icon}`)}
            aria-pressed={(option.icon ?? 'signpost') === icon} className="admin-button admin-button-secondary h-11 w-11 p-0"
            key={icon} onClick={() => { onChange({ ...option, icon }); setIconsOpen(false); anchorRef.current?.focus() }} type="button">
            <LifecycleStageMark stage={{ ...option, key: option.value, icon }} />
          </button>)}
        </div>
      </Popover>
    </div>
  )
}

export const LifecycleStageEditor = ({ schema, field, onClose }: {
  schema: CrmObject; field: CrmField; onClose: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  const [options, setOptions] = useState(field.options)
  const [invalid, setInvalid] = useState(false)
  const action = useCrmAction(schema, onClose)
  const frozen = action.pending || action.result?.state === 'confirmation'
  const submit = (event: FormEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (frozen) return
    const definition = CrmFieldDefinitionSchema.safeParse({ key: field.key, label: field.label,
      description: field.description, type: 'select', multiple: field.multiple,
      options: options.map((option) => ({ ...option, label: option.label.trim() })) })
    if (!definition.success || !options.length || options.length > 30
      || options.some((option) => option.label.length > 120)) {
      setInvalid(true); return
    }
    setInvalid(false)
    void action.run({ method: 'put', path: `/fields/${encodeURIComponent(field.key)}`,
      body: { authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion, field: definition.data },
    })
  }
  return (
    <Dialog dismissDisabled={action.pending} onClose={onClose} open title={t('lifecycle.edit')}>
      <form className="grid min-w-0 gap-4" onSubmit={submit}>
        <CrmMutationFeedback action={action} />
        <p className="text-sm text-[var(--tx2)]">{t('lifecycle.help')}</p>
        {invalid ? <Notice role="alert" tone="danger">{t('lifecycle.invalid')}</Notice> : null}
        <div className="max-h-[55dvh] overflow-y-auto">
          {options.map((option, index) => <StageRow disabled={frozen} key={option.value} option={option}
            onChange={(next) => setOptions((current) =>
              current.map((item, position) => position === index ? next : item))}
            onRemove={() => setOptions((current) => current.filter((_, position) => position !== index))} />)}
        </div>
        <button className="admin-button admin-button-secondary justify-self-start" disabled={frozen || options.length >= 30}
          onClick={() => setOptions((current) => [...current, { value: `stage_${crypto.randomUUID().replaceAll('-', '')}`,
            label: t('lifecycle.newName'), icon: 'signpost' }])} type="button">{t('lifecycle.add')}</button>
        <div className="flex justify-end gap-2">
          <button className="admin-button admin-button-secondary" disabled={action.pending} onClick={onClose} type="button">
            {t('fields.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={frozen} type="submit">
            {t(action.pending ? 'fields.saving' : 'fields.save')}</button>
        </div>
      </form>
    </Dialog>
  )
}
