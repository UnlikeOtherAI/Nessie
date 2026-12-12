import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TabBar } from '../../components/primitives/TabBar'
import { FormError, FormSuccess } from '../../components/shared/FormActions'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { useCanModifyProject } from '../../facades/projects/administration'
import { useProjects } from '../../facades/projects/hooks'
import {
  PROJECT_SETTINGS_SECTIONS,
} from '../../navigation/project-sections'
import { lazyDoorway } from '../../lib/lazy-doorway'
import { useTabParam } from '../../navigation/useTabParam'
import { ProjectGeneralSection } from './settings/ProjectGeneralSection'

const FieldsSettingsSection = lazyDoorway(
  () => import('./settings/FieldsSettingsSection').then((module) => ({ default: module.FieldsSettingsSection })),
)
const ProjectBoardsSection = lazyDoorway(
  () => import('./settings/ProjectBoardsSection').then((module) => ({ default: module.ProjectBoardsSection })),
)
const ProjectComputersSection = lazyDoorway(
  () => import('./settings/ProjectComputersSection').then((module) => ({ default: module.ProjectComputersSection })),
)
const ProjectPeopleSection = lazyDoorway(
  () => import('./settings/ProjectPeopleSection').then((module) => ({ default: module.ProjectPeopleSection })),
)
const LegacySourceSettings = lazyDoorway(
  () => import('./settings/LegacySourceSettings').then((module) => ({ default: module.LegacySourceSettings })),
)

type ProjectSettingsPageProps = {
  projectId: string
}

/**
 * A project's one Settings page (plan §6.5). Everything that configures the
 * project is a section of it, chosen by `?section=` through `useTabParam` — a
 * tab, so it is linkable and written with `replace`, and Back leaves the
 * project rather than walking the sections somebody passed through:
 *
 *   General (name, description, picture, visibility, and Delete) · People ·
 *   Boards (the list; each board's own settings page is unchanged) · Fields ·
 *   Computers. Connected sources belong to each board's settings.
 *
 * Labels are not here: a label belongs to a board, so they are managed on
 * Board → Settings → Labels.
 */
export const ProjectSettingsPage = ({ projectId }: ProjectSettingsPageProps) => {
  const { t } = useTranslation('projects')
  // `source` belongs to Connected tools: switching away drops it in the same
  // replace, so a later visit opens on the first tool rather than a stale one.
  const [section, selectSection] = useTabParam('section', [...PROJECT_SETTINGS_SECTIONS, 'sources'] as const, 'general', {
    clears: ['source'],
  })
  const canModify = useCanModifyProject(projectId)
  const projectsQuery = useProjects()
  const project = projectsQuery.data?.find((candidate) => candidate.id === projectId)

  // Fields save as they change; this line acknowledges
  // each save and clears itself, so it never reads as a standing status.
  const [saveState, setSaveState] = useState<{
    status: 'error' | 'idle' | 'success'
    message?: string
  }>({ status: 'idle' })
  useEffect(() => {
    if (saveState.status !== 'success') return
    const id = window.setTimeout(() => setSaveState({ status: 'idle' }), 2500)
    return () => window.clearTimeout(id)
  }, [saveState.status])
  const onSaved = () => setSaveState({ status: 'success' })
  const onSaveError = (message: string) => setSaveState({ status: 'error', message })

  return (
    <PageBody>
      <TabBar
        ariaLabel={t('projectSettings.sections')}
        idPrefix="project-settings"
        items={PROJECT_SETTINGS_SECTIONS.map((value) => ({ label: t(`projectSettings.sectionLabels.${value}`), value }))}
        onChange={selectSection}
        role="tablist"
        size="sm"
        value={section}
      />

      {!canModify ? (
        <p className="text-sm text-[color:var(--tx3)]">
          {t('projectSettings.permission')}
        </p>
      ) : null}
      <FormSuccess>{saveState.status === 'success' ? t('boardSettings.saved') : undefined}</FormSuccess>
      <FormError>{saveState.status === 'error' ? saveState.message : undefined}</FormError>

      <div
        aria-labelledby={`project-settings-tab-${section}`}
        className="grid gap-6"
        id={`project-settings-tabpanel-${section}`}
        role="tabpanel"
      >
        {section === 'fields' ? (
          <FieldsSettingsSection
            canAdminister={canModify}
            onSaveError={onSaveError}
            onSaved={onSaved}
            projectId={projectId}
          />
        ) : section === 'sources' ? (
          <LegacySourceSettings projectId={projectId} />
        ) : section === 'boards' ? (
          <ProjectBoardsSection canModify={canModify} projectId={projectId} />
        ) : section === 'computers' ? (
          <ProjectComputersSection projectId={projectId} />
        ) : (
          <QueryState loadingVariant="detail"
            errorLabel={t('projectSettings.loadError')}
            isEmpty={!project}
            emptyLabel={t('projectSettings.unavailable')}
            loadingLabel={t('projectSettings.loading')}
            query={projectsQuery}
          >
            {() => project ? (
              section === 'people'
                ? <ProjectPeopleSection canModify={canModify} project={project} />
                // Keyed by the project: a different project is a fresh form,
                // never the previous project's unsaved edits.
                : <ProjectGeneralSection canModify={canModify} key={project.id} project={project} />
            ) : null}
          </QueryState>
        )}
      </div>
    </PageBody>
  )
}
