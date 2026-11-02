import { AGENT_STORE_CATEGORIES, type AgentStoreCategory, type AgentStoreListingFields } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { FIELD_LIMITS, type PublishFormProblem } from './publish-view'

type PublishListingFieldsProps = {
  /** From the second version on, the listing says what changed. */
  changeNoteRequired: boolean
  onChange: (next: AgentStoreListingFields) => void
  /**
   * A field was left, or the category chosen: where the listing saves as it
   * changes, this is when. Absent where the listing is sent once, in step 1.
   */
  onCommit?: (next: AgentStoreListingFields) => void
  /** Marked only once the person has tried to go on. */
  problems: readonly PublishFormProblem[]
  value: AgentStoreListingFields
}

/**
 * The listing's own words — what strangers read before they add the agent.
 * The same fields in step 1 and behind "Edit the listing" in step 2, where a
 * finding in them is fixed.
 */
export const PublishListingFields = ({
  changeNoteRequired,
  onChange,
  onCommit,
  problems,
  value,
}: PublishListingFieldsProps) => {
  const { t } = useTranslation('agentStore')
  const patch = (next: Partial<AgentStoreListingFields>) => onChange({ ...value, ...next })
  const leave = onCommit ? { onBlur: () => onCommit(value) } : {}
  const required = (problem: PublishFormProblem): string | undefined =>
    problems.includes(problem) ? t('publish.required') : undefined

  return (
    <div className="grid gap-4" data-testid="publish-listing-fields">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField error={required('name')} label={t('publish.fieldName')} required>
          <Input
            maxLength={FIELD_LIMITS.name}
            onChange={(event) => patch({ name: event.target.value })}
            {...leave}
            value={value.name}
          />
        </FormField>
        <FormField label={t('publish.fieldRole')}>
          <Input
            maxLength={FIELD_LIMITS.role}
            onChange={(event) => patch({ role: event.target.value })}
            {...leave}
            value={value.role}
          />
        </FormField>
      </div>
      <FormField
        error={required('summary')}
        help={t('publish.fieldSummaryHelp')}
        label={t('publish.fieldSummary')}
        required
      >
        <Input
          maxLength={FIELD_LIMITS.summary}
          onChange={(event) => patch({ summary: event.target.value })}
          {...leave}
          value={value.summary}
        />
      </FormField>
      <FormField
        error={required('description')}
        help={t('publish.fieldDescriptionHelp')}
        label={t('publish.fieldDescription')}
        required
      >
        <Textarea
          maxLength={FIELD_LIMITS.description}
          onChange={(event) => patch({ description: event.target.value })}
          {...leave}
          rows={5}
          value={value.description}
        />
      </FormField>
      <FormField className="max-w-sm" label={t('publish.fieldCategory')}>
        <Select
          onChange={(event) => {
            const next = { ...value, category: event.target.value as AgentStoreCategory }
            onChange(next)
            onCommit?.(next)
          }}
          value={value.category}
        >
          {AGENT_STORE_CATEGORIES.map((category) => (
            <option key={category} value={category}>{t(`category.${category}`)}</option>
          ))}
        </Select>
      </FormField>
      {changeNoteRequired ? (
        <FormField
          error={required('changeNote')}
          help={t('publish.fieldChangeNoteHelp')}
          label={t('publish.fieldChangeNote')}
          required
        >
          <Textarea
            maxLength={FIELD_LIMITS.changeNote}
            onChange={(event) => patch({ changeNote: event.target.value })}
            {...leave}
            rows={2}
            value={value.changeNote ?? ''}
          />
        </FormField>
      ) : null}
    </div>
  )
}
