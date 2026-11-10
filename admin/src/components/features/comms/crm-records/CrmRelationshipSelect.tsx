import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Popover } from '../../../overlays/Popover'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { FormField, useFormFieldControl } from '../../../shared/FormField'
import { Row, RowList } from '../../../shared/RowList'
import { relationshipPath, type RelationshipChoice } from './relationship-choices'

export const relationshipObjectLabel = (choice: RelationshipChoice, t: (key: string) => string) =>
  choice.objectLabel ?? t(choice.targetObjectId === null ? 'profiles.anyRecordType' : 'profiles.unknownRecordType')

export const relationshipDisplayPath = (
  choice: RelationshipChoice, current: string, other: string,
  t: (key: string, options: { name: string }) => string,
) => relationshipPath(choice, choice.relation.fromObjectId === choice.relation.toObjectId
  ? t('profiles.currentRecord', { name: current }) : current, other)

const relationshipLabel = (choice: RelationshipChoice, current: string, t: TFunction<'commsCrm'>) =>
  t('profiles.relationshipPath', relationshipDisplayPath(choice, current, relationshipObjectLabel(choice, t), t))

const RelationshipControl = ({ choices, selected, current, disabled, onChange }: {
  choices: RelationshipChoice[]; selected: RelationshipChoice; current: string
  disabled: boolean; onChange: (value: string) => void
}) => {
  const { t } = useTranslation('commsCrm')
  const control = useFormFieldControl()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const options = useRef(new Map<string, HTMLButtonElement>())
  const [open, setOpen] = useState(false)
  const title = (choice: RelationshipChoice) => relationshipLabel(choice, current, t)
  const reveal = (value = selected.value) => {
    setOpen(true)
    requestAnimationFrame(() => options.current.get(value)?.focus())
  }
  const move = (event: KeyboardEvent, value: string) => {
    if (event.key === 'Tab') { setOpen(false); trigger.current?.focus(); return }
    const index = choices.findIndex(choice => choice.value === value)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
      : event.key === 'ArrowDown' ? (index + 1) % choices.length
        : event.key === 'ArrowUp' ? (index - 1 + choices.length) % choices.length : null
    if (next === null) return
    event.preventDefault()
    options.current.get(choices[next]!.value)?.focus()
  }
  return <>
    <button aria-label={t('profiles.relationship')} aria-controls={open ? id : undefined}
      aria-describedby={[control?.describedBy, `${id}-value`].filter(Boolean).join(' ')}
      aria-expanded={open} aria-haspopup="listbox" className="admin-input flex items-center gap-3 text-left"
      disabled={disabled} id={control?.id} ref={trigger} type="button"
      onClick={() => open ? setOpen(false) : reveal()}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); reveal() }
      }}>
      <span className="min-w-0 flex-1 whitespace-normal break-words" id={`${id}-value`}>{title(selected)}</span>
      <Icon name="chevronDown" size="sm" />
    </button>
    <Popover anchorRef={trigger} id={id} label={t('profiles.relationship')} matchAnchorWidth
      open={open && !disabled} onClose={() => setOpen(false)} role="listbox"
      className="overflow-y-auto rounded-lg bg-[color:var(--panel)] shadow-lg">
      <RowList>
        {choices.map(choice => <Row key={choice.value} role="option" ariaSelected={choice.value === selected.value}
          data={{ 'data-relationship-value': choice.value }}
          className="min-h-11"
          selected={choice.value === selected.value} wrapTitle
          elementRef={node => {
            if (node) options.current.set(choice.value, node)
            else options.current.delete(choice.value)
          }}
          tabIndex={choice.value === selected.value ? 0 : -1} title={title(choice)}
          trailing={choice.value === selected.value ? <Icon name="check" size="sm" /> : undefined}
          onKeyDown={event => move(event, choice.value)} onClick={() => {
            onChange(choice.value); setOpen(false); trigger.current?.focus()
          }}>
          {choices.some(other => other.value !== choice.value && title(other) === title(choice)) ? (
            <span className="mt-1 block whitespace-normal text-xs text-[color:var(--tx3)]">
              {t(`profiles.relationshipCardinality.${choice.relation.cardinality}`)}
              {choice.fieldLabel ? ` · ${choice.fieldLabel}` : ''}
              {choice.relation.inverseLabel ? ` · ${choice.relation.inverseLabel}` : ''}
            </span>
          ) : null}
        </Row>)}
      </RowList>
    </Popover>
  </>
}

/** One bounded choice, using the shared overlay and record-row keyboard surface. */
export const CrmRelationshipSelect = (props: Parameters<typeof RelationshipControl>[0]) => {
  const { t } = useTranslation('commsCrm')
  const name = relationshipLabel(props.selected, props.current, t)
  const ambiguous = props.choices.some(choice => choice.value !== props.selected.value
    && relationshipLabel(choice, props.current, t) === name)
  return <FormField label={t('profiles.relationship')} help={<div className="grid gap-3">
    <p>{t('profiles.relationshipHelp', { name: props.current })}</p>
    {ambiguous ? <Notice tone="warning">{t('profiles.indistinguishableRelationships', {
      relationship: name,
    })}</Notice> : null}
  </div>}>
    <RelationshipControl {...props} />
  </FormField>
}
