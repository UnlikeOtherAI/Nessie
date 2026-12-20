import { useTranslation } from 'react-i18next'

import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { newListNameTaken, type ContactList, type ListChoice } from './add-contacts-model'

const NEW = '__new__'

/**
 * Which list the contacts go into. One dropdown: no list, each list the
 * person has, and "New list…", which asks for the name right here rather
 * than sending them off to make the list first and come back. A name they
 * already use points them back at the dropdown instead of making a second.
 */
export const ListChooser = ({ allowNone = true, disabled = false, lists, nameError, onChange, value }: {
  /** Off where the question is which list, not whether: putting one person in a list. */
  allowNone?: boolean
  disabled?: boolean
  lists: readonly ContactList[]
  nameError?: string
  onChange: (choice: ListChoice) => void
  value: ListChoice
}) => {
  const { t } = useTranslation('commsCrm')
  const selected = value.kind === 'none' ? '' : value.kind === 'new' ? NEW : value.id
  const taken = !disabled && value.kind === 'new' && newListNameTaken(lists, value.name)
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField label={t('add.list.label')}>
        <Select
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value
            onChange(next === '' ? { kind: 'none' } : next === NEW ? { kind: 'new', name: '' } : { kind: 'existing', id: next })
          }}
          value={selected}
        >
          {allowNone ? <option value="">{t('add.list.none')}</option> : null}
          {lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
          <option value={NEW}>{t('add.list.new')}</option>
        </Select>
      </FormField>
      {value.kind === 'new' ? (
        <FormField error={nameError || (taken ? t('add.list.taken', { name: value.name.trim() }) : undefined)} label={t('add.list.name')} required>
          <Input
            autoFocus
            disabled={disabled}
            maxLength={120}
            onChange={(event) => onChange({ kind: 'new', name: event.target.value })}
            placeholder={t('add.list.namePlaceholder')}
            value={value.name}
          />
        </FormField>
      ) : null}
    </div>
  )
}
