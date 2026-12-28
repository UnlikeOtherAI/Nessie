import { useTranslation } from 'react-i18next'
import type { GuestProjectRef } from '@nessie/schemas'

import { Checkbox } from '../../primitives/Checkbox'
import { FormError } from '../../shared/FormActions'

/** A preselection or an earlier read may include projects no longer in the picker. */
export const selectedGuestProjects = (projects: readonly GuestProjectRef[], selected: readonly string[]) => {
  const offered = new Set(projects.map(({ id }) => id))
  return selected.filter((id) => offered.has(id))
}

/**
 * The projects a guest works in, chosen from the ones the caller may share
 * (docs/standards/project-guests.md). One picker for inviting a guest and
 * for changing their projects, so both say the same thing about what opens up.
 */
export const GuestProjectPicker = ({
  error,
  onChange,
  projects,
  selected,
}: {
  error?: string | undefined
  onChange: (projectIds: string[]) => void
  projects: readonly GuestProjectRef[]
  selected: readonly string[]
}) => {
  const { t } = useTranslation('settings')
  if (projects.length === 0) {
    return <p className="text-sm text-[color:var(--tx3)]">{t('members.guests.noShareable')}</p>
  }
  const toggle = (projectId: string, checked: boolean) =>
    onChange(checked ? [...selected, projectId] : selected.filter((id) => id !== projectId))
  return (
    <fieldset className="space-y-2" aria-invalid={error ? true : undefined}>
      <legend className="text-sm font-medium text-[color:var(--tx)]">{t('members.guests.projects')}</legend>
      <p className="text-xs text-[color:var(--tx3)]">{t('members.guests.projectsHint')}</p>
      <div className="space-y-1">
        {projects.map((project) => (
          <Checkbox
            checked={selected.includes(project.id)}
            key={project.id}
            label={project.name}
            onChange={(checked) => toggle(project.id, checked)}
            target="row"
          />
        ))}
      </div>
      <FormError>{error}</FormError>
    </fieldset>
  )
}
