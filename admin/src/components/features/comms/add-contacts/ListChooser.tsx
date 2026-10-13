import { useTranslation } from 'react-i18next'

import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import type { ContactList, ListChoice } from './add-contacts-model'

const NEW = '__new__'

/**
 * Which list the contacts go into. One dropdown: no list, each list the
 * person has, and "New list…", which asks for the name right here rather
 * than sending them off to make the list first and come back.
 */
export const ListChooser = ({ disabled = false, lists, onChange, value }: {
  disabled?: boolean
  lists: readonly ContactList[]
  onChange: (choice: ListChoice) => void
  value: ListChoice
}) => {
  const { t } = useTranslation('commsCrm')
  const selected = value.kind === 'none' ? '' : value.kind === 'new' ? NEW : value.id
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
          <option value="">{t('add.list.none')}</option>
          {lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
          <option value={NEW}>{t('add.list.new')}</option>
        </Select>
      </FormField>
      {value.kind === 'new' ? (
        <FormField label={t('add.list.name')} required>
          <Input
            autoFocus
            disabled={disabled}
            onChange={(event) => onChange({ kind: 'new', name: event.target.value })}
            placeholder={t('add.list.namePlaceholder')}
            value={value.name}
          />
        </FormField>
      ) : null}
    </div>
  )
}
