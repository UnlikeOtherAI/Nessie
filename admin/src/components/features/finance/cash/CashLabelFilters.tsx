import { useTranslation } from 'react-i18next'
import { useCashLabels } from '../../../../facades/finance-cash/classification-api'
import { labelOption } from '../../../../facades/finance-cash/classification-model'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'

export function CashLabelFilters({ categoryId, tagId, onChange }: {
  categoryId: string; tagId: string; onChange: (key: 'categoryId' | 'tagId', value: string) => void
}) {
  const { t } = useTranslation('finance')
  const query = useCashLabels()
  const labels = query.data?.labels ?? []
  if (!labels.length && !categoryId && !tagId) return null
  return <div className="flex flex-wrap gap-3" data-nessie-private>
    {([{ group: 'category', key: 'categoryId', value: categoryId }, { group: 'tag', key: 'tagId', value: tagId }] as const)
      .map(({ group, key, value }) => {
        const options = labels.filter(label => label.group === group).map(label => labelOption(label, t))
        if (!options.length && !value) return null
        const category = group === 'category'
        return <FormField key={group} label={t(category ? 'cashLabels.category' : 'cashLabels.tag')}>
          <Select value={value} onChange={event => {
            if (!event.target.value || query.canUse()) onChange(key, event.target.value)
          }}>
            <option value="">{t(category ? 'cashLabels.allCategories' : 'cashLabels.allTags')}</option>
            {value && !options.some(option => option.id === value) ?
              <option value={value}>{t(query.data || query.isError ? 'cashLabels.unavailableLabel' : 'cash.loading')}</option> : null}
            {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
          </Select>
        </FormField>
      })}
  </div>
}
