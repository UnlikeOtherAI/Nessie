import { useTranslation } from 'react-i18next'
import type { useProjects } from '../../facades/projects/hooks'
import { FormField } from './FormField'
import { Select } from './FormControls'
import { QueryState } from './QueryState'

type ProjectQuery = ReturnType<typeof useProjects>

export const selectableProjects = (query: ProjectQuery) =>
  query.isSuccess ? query.data.filter(project => !project.archivedAt) : []

/** A project audience always needs an explicit choice, even with one result. */
export const ProjectChoiceField = ({
  error, id, label, onChange, placeholder, query, value,
}: {
  error?: string
  id?: string
  label: string
  onChange: (projectId: string | null) => void
  placeholder: string
  query: ProjectQuery
  value: string | null
}) => {
  const { t } = useTranslation('projects')
  const choices = selectableProjects(query)
  return (
    <QueryState emptyLabel={t('index.empty')} errorLabel={t('index.loadFailed')}
      isEmpty={choices.length === 0} loadingLabel={t('index.loading')} query={query}>
      {() => (
        <FormField error={error} id={id} label={label} required>
          <Select onChange={event => onChange(event.target.value || null)}
            value={choices.some(project => project.id === value) ? value ?? '' : ''}>
            <option disabled value="">{placeholder}</option>
            {choices.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
          </Select>
        </FormField>
      )}
    </QueryState>
  )
}
