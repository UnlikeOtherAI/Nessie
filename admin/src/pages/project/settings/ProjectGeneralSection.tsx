import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PROJECT_ABBREVIATION_MAX, ProjectAbbreviationSchema } from '@nessie/schemas'
import { ChoiceGroup } from '../../../components/shared/ChoiceGroup'
import { Input, Textarea } from '../../../components/shared/FormControls'
import { FormField } from '../../../components/shared/FormField'
import { Section } from '../../../components/shared/PageBody'
import { SaveStatus } from '../../../components/shared/SaveStatus'
import { useUpdateProject } from '../../../facades/projects/hooks'
import { useAutosave } from '../../../hooks/useAutosave'
import type { ProjectRecord } from '../../../lib/api-client'
import { ProjectDeleteSection } from './ProjectDeleteSection'
import { ProjectQualityReadinessSetting } from './ProjectQualityReadinessSetting'
import { ProjectShortcutSetting } from './ProjectShortcutSetting'
import { ProjectPictureField, type ProjectPicture } from './ProjectPictureField'
import {
  projectChangeRefusal,
  type ProjectVisibility,
} from './project-settings-presentation'

type ProjectGeneralSectionProps = {
  canModify: boolean
  project: ProjectRecord
}

type ProjectPatch = Partial<ProjectPicture> & {
  abbreviation?: string
  description?: string | null
  name?: string
  visibility?: ProjectVisibility
}

const VISIBILITIES: ProjectVisibility[] = ['public', 'protected']

/**
 * Settings › General: what the project is called, what its ticket keys start
 * with, what it is for and its picture — what the project's old edit dialog held — and who outside it may
 * see it. Deleting the project closes the section.
 *
 * Everything saves as it changes (docs/standards/design-system.md → "Settings
 * save as they change"): the name when it is left or Enter is pressed, the
 * description when typing rests, the picture when it is chosen, the visibility
 * when it is picked — and then a line says what that means. Only what differs
 * from the project is sent. A person who may not change the project sees every
 * field, disabled; the page's own line says who can (plan R9).
 */
export const ProjectGeneralSection = ({ canModify, project }: ProjectGeneralSectionProps) => {
  const { t } = useTranslation('projects')
  const { mutateAsync: updateProject } = useUpdateProject()
  const savedVisibility: ProjectVisibility = project.visibility ?? 'public'
  const [name, setName] = useState(project.name)
  const [abbreviation, setAbbreviation] = useState(project.abbreviation ?? '')
  const [description, setDescription] = useState(project.description ?? '')
  const [picture, setPicture] = useState<ProjectPicture>({
    avatarAttachmentId: project.avatarAttachmentId,
    avatarEmoji: project.avatarEmoji,
  })
  const [visibility, setVisibility] = useState<ProjectVisibility>(savedVisibility)
  // The visibility this visit began with: a change of it is followed by what it means.
  const [openedVisibility] = useState(savedVisibility)
  const [error, setError] = useState<string | null>(null)
  // What the project holds, as far as this page knows: the project as read,
  // then every change that landed — so a name sent on Enter is not sent again
  // when the field is then left.
  const held = useRef(project)

  const autosave = useAutosave<ProjectPatch>(async (patch) => {
    const stored = held.current
    const changes: ProjectPatch = {
      ...(patch.name !== undefined && patch.name !== stored.name ? { name: patch.name } : {}),
      ...(patch.abbreviation !== undefined && patch.abbreviation !== stored.abbreviation
        ? { abbreviation: patch.abbreviation } : {}),
      ...(patch.description !== undefined && patch.description !== (stored.description ?? null)
        ? { description: patch.description } : {}),
      ...(patch.avatarAttachmentId !== undefined ? { avatarAttachmentId: patch.avatarAttachmentId } : {}),
      ...(patch.avatarEmoji !== undefined ? { avatarEmoji: patch.avatarEmoji } : {}),
      ...(patch.visibility && patch.visibility !== (stored.visibility ?? 'public')
        ? { visibility: patch.visibility } : {}),
    }
    if (Object.keys(changes).length === 0) return
    await updateProject({ projectId: stored.id, ...changes })
    held.current = { ...held.current, ...changes }
    // A retried choice shows what it saved.
    if (changes.visibility) setVisibility(changes.visibility)
    if (changes.avatarAttachmentId !== undefined || changes.avatarEmoji !== undefined) {
      setPicture({
        avatarAttachmentId: changes.avatarAttachmentId ?? null,
        avatarEmoji: changes.avatarEmoji ?? null,
      })
    }
  }, (patch, cause) => {
    setError(projectChangeRefusal(cause))
    // A refused choice goes back to what the project holds; typed words stay for Retry.
    const stored = held.current
    if (patch.visibility) setVisibility(stored.visibility ?? 'public')
    if (patch.avatarAttachmentId !== undefined || patch.avatarEmoji !== undefined) {
      setPicture({ avatarAttachmentId: stored.avatarAttachmentId, avatarEmoji: stored.avatarEmoji })
    }
  })
  const { flush, retry, save, saveAfterRest, state } = autosave
  const disabled = !canModify
  const nameMissing = !name.trim()

  const typedAbbreviation = ProjectAbbreviationSchema.safeParse(abbreviation)

  const commitAbbreviation = () => {
    // One the rule refuses is held, with the rule on the field.
    if (!canModify || !typedAbbreviation.success) return
    setAbbreviation(typedAbbreviation.data)
    save({ abbreviation: typedAbbreviation.data })
  }

  const commitName = () => {
    // An empty name is held, with its rule on the field.
    if (canModify && !nameMissing) save({ name: name.trim() })
  }

  return (
    <>
      <div className="grid gap-6">
        <div className="-mb-5 flex min-h-5 justify-end">
          <SaveStatus error={error} onRetry={retry} state={state} />
        </div>
        <Section title={t('projectSettings.nameAndDescription')}>
          <FormField
            error={canModify && nameMissing ? t('projectSettings.nameRequired') : undefined}
            label={t('common.name')}
            required
          >
            <Input
              autoComplete="off"
              disabled={disabled}
              onBlur={commitName}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') commitName() }}
              value={name}
            />
          </FormField>
          {/* Absent only from an API build older than ticket keys. */}
          {project.abbreviation === undefined ? null : (
            <FormField
              error={canModify && !typedAbbreviation.success ? t('projectSettings.abbreviationRule') : undefined}
              help={t('projectSettings.abbreviationHelp', {
                example: `${typedAbbreviation.success ? typedAbbreviation.data : project.abbreviation}-42`,
              })}
              label={t('projectSettings.abbreviation')}
              required
            >
              <Input
                autoCapitalize="characters"
                autoComplete="off"
                className="max-w-40 uppercase"
                disabled={disabled}
                maxLength={PROJECT_ABBREVIATION_MAX}
                onBlur={commitAbbreviation}
                onChange={(event) => setAbbreviation(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') commitAbbreviation() }}
                spellCheck={false}
                value={abbreviation}
              />
            </FormField>
          )}
          <FormField
            help={t('editDialog.descriptionHint')}
            label={t('editDialog.description')}
          >
            <Textarea
              disabled={disabled}
              maxLength={500}
              onBlur={flush}
              onChange={(event) => {
                setDescription(event.target.value)
                saveAfterRest({ description: event.target.value.trim() || null })
              }}
              placeholder={t('editDialog.descriptionPlaceholder')}
              rows={2}
              value={description}
            />
          </FormField>
        </Section>

        <Section
          description={t('projectSettings.pictureDescription')}
          title={t('projectSettings.picture')}
        >
          <ProjectPictureField
            disabled={disabled}
            onChange={(next) => {
              setPicture(next)
              save(next)
            }}
            picture={picture}
          />
        </Section>

        <ProjectShortcutSetting projectId={project.id} />
        <ProjectQualityReadinessSetting canModify={canModify} projectId={project.id} />

        <Section title={t('projectSettings.visibilityTitle')}>
          <ChoiceGroup<ProjectVisibility>
            label={t('createDialog.visibility')}
            labelHidden
            onChange={(next) => {
              setVisibility(next)
              save({ visibility: next })
            }}
            options={VISIBILITIES.map((value) => ({
              description: t(`projectSettings.visibility.${value}Description`),
              disabled: disabled,
              label: t(`createDialog.${value}`),
              value,
            }))}
            value={visibility}
            variant="card"
          />
          {visibility !== openedVisibility ? (
            <p className="text-sm text-[color:var(--tx2)]" role="status">
              {t(`projectSettings.visibility.${visibility}Consequence`)}
            </p>
          ) : null}
        </Section>
      </div>

      <ProjectDeleteSection canModify={canModify} project={project} />
    </>
  )
}
