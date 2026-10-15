import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ChoiceGroup } from '../../../components/shared/ChoiceGroup'
import { FormActions, FormError, FormSuccess } from '../../../components/shared/FormActions'
import { Input, Textarea } from '../../../components/shared/FormControls'
import { FormField } from '../../../components/shared/FormField'
import { Section } from '../../../components/shared/PageBody'
import { useUpdateProject } from '../../../facades/projects/hooks'
import type { ProjectRecord } from '../../../lib/api-client'
import { ProjectDeleteSection } from './ProjectDeleteSection'
import { ProjectPictureField, type ProjectPicture } from './ProjectPictureField'
import {
  projectChangeRefusal,
  type ProjectVisibility,
} from './project-settings-presentation'

type ProjectGeneralSectionProps = {
  canModify: boolean
  project: ProjectRecord
}

const VISIBILITIES: ProjectVisibility[] = ['public', 'protected']

/**
 * Settings › General: what the project is called, what it is for and its
 * picture — what the project's old edit dialog held — and who outside it may
 * see it, which the API always accepted and no screen offered. Deleting the
 * project closes the section.
 *
 * One Save for the form, and only what changed is sent. A person who may not
 * change the project sees every field, disabled; the page's own line says who
 * can (plan R9).
 */
export const ProjectGeneralSection = ({ canModify, project }: ProjectGeneralSectionProps) => {
  const { t } = useTranslation('projects')
  const updateProject = useUpdateProject()
  const savedVisibility: ProjectVisibility = project.visibility ?? 'public'
  // Untouched fields follow live reads. A refreshed visibility must never
  // become an implicit public-visibility write when somebody edits the name.
  const [nameEdit, setName] = useState<string | null>(null)
  const [descriptionEdit, setDescription] = useState<string | null>(null)
  const [pictureEdit, setPicture] = useState<ProjectPicture | null>(null)
  const [visibilityEdit, setVisibility] = useState<ProjectVisibility | null>(null)
  const name = nameEdit ?? project.name
  const description = descriptionEdit ?? project.description ?? ''
  const picture = pictureEdit ?? {
    avatarAttachmentId: project.avatarAttachmentId,
    avatarEmoji: project.avatarEmoji,
  }
  const visibility = visibilityEdit ?? savedVisibility
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  // "Saved." acknowledges and then clears itself, so it never reads as a
  // standing status line.
  useEffect(() => {
    if (!saved) return
    const id = window.setTimeout(() => setSaved(false), 2500)
    return () => window.clearTimeout(id)
  }, [saved])

  const trimmedName = name.trim()
  const trimmedDescription = description.trim()
  const changes = {
    ...(trimmedName !== project.name ? { name: trimmedName } : {}),
    ...(trimmedDescription !== (project.description ?? '')
      ? { description: trimmedDescription || null }
      : {}),
    ...(picture.avatarAttachmentId !== project.avatarAttachmentId
      || picture.avatarEmoji !== project.avatarEmoji
      ? picture
      : {}),
    ...(visibility !== savedVisibility ? { visibility } : {}),
  }
  const changed = Object.keys(changes).length > 0
  const busy = uploading || updateProject.isPending
  const disabled = !canModify || updateProject.isPending

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canModify || !trimmedName || !changed) return
    setError(null)
    try {
      await updateProject.mutateAsync({ projectId: project.id, ...changes })
      setName(null)
      setDescription(null)
      setPicture(null)
      setVisibility(null)
      setSaved(true)
    } catch (cause) {
      setError(projectChangeRefusal(cause))
    }
  }

  return (
    <>
      <form className="grid gap-6" noValidate onSubmit={(event) => void submit(event)}>
        <Section title={t('projectSettings.nameAndDescription')}>
          <FormField label={t('common.name')} required>
            <Input
              autoComplete="off"
              disabled={disabled}
              onChange={(event) => { setName(event.target.value); setError(null) }}
              value={name}
            />
          </FormField>
          <FormField
            help={t('editDialog.descriptionHint')}
            label={t('editDialog.description')}
          >
            <Textarea
              disabled={disabled}
              maxLength={500}
              onChange={(event) => setDescription(event.target.value)}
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
            onBusyChange={setUploading}
            onChange={setPicture}
            picture={picture}
          />
        </Section>

        <Section title={t('projectSettings.visibilityTitle')}>
          <ChoiceGroup<ProjectVisibility>
            label={t('createDialog.visibility')}
            labelHidden
            onChange={setVisibility}
            options={VISIBILITIES.map((value) => ({
              description: t(`projectSettings.visibility.${value}Description`),
              disabled: disabled,
              label: t(`createDialog.${value}`),
              value,
            }))}
            value={visibility}
            variant="card"
          />
          {visibility !== savedVisibility ? (
            <p className="text-sm text-[color:var(--tx2)]" role="status">
              {t(`projectSettings.visibility.${visibility}Consequence`)}
            </p>
          ) : null}
        </Section>

        <FormError>{error ?? undefined}</FormError>
        <FormSuccess>{saved ? t('boardSettings.saved') : undefined}</FormSuccess>
        <FormActions>
          <button
            className="admin-button admin-button-primary"
            disabled={!canModify || !trimmedName || !changed || busy}
            type="submit"
          >
            {updateProject.isPending ? t('common.saving') : t('editDialog.saveChanges')}
          </button>
        </FormActions>
      </form>

      <ProjectDeleteSection canModify={canModify} project={project} />
    </>
  )
}
