import { ApiClientError } from '@nessie/client-core'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformSkillCategoryRecord } from '@nessie/schemas'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { FormError } from '../../shared/FormActions'
import { SaveStatus } from '../../shared/SaveStatus'
import { usePlatformSkillMutation } from '../../../facades/platform-skills/hooks'
import { useAutosave } from '../../../hooks/useAutosave'

type Rename = (category: PlatformSkillCategoryRecord, name: string) => void

/** One category: its name, saved when it is left, and Archive, which takes where its skills go. */
const CategoryRow = ({ category, categories, onRename }: {
  category: PlatformSkillCategoryRecord; categories: PlatformSkillCategoryRecord[]; onRename: Rename
}) => {
  const { t } = useTranslation('platformSkills'), mutation = usePlatformSkillMutation()
  const [name, setName] = useState(category.name), [moveToCategoryId, setDestination] = useState('')
  const archive = () => void mutation.mutateAsync({ method: 'patch',
    path: `/api/v1/agents/platform-skills/categories/${category.id}`, result: 'category',
    body: { name: category.name, revision: category.revision, archive: true,
      ...(moveToCategoryId ? { moveToCategoryId } : {}) },
  }).catch(() => undefined)
  // A category always has a name: an emptied field goes back to the one it has.
  const leave = () => {
    const next = name.trim()
    if (!next) setName(category.name)
    else if (next !== category.name) onRename(category, next)
  }
  return <fieldset aria-label={category.name} className="grid gap-3 border-b border-[color:var(--sep)] py-4">
    <FormField label={t('name')}><Input maxLength={120} onBlur={leave}
      onChange={event => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') leave() }}
      value={name} /></FormField>
    <FormField label={t('moveBeforeArchive')}><Select value={moveToCategoryId}
      onChange={event => setDestination(event.target.value)}>
      <option value="">{t('emptyCategoryOnly')}</option>{categories.filter(row => row.id !== category.id).map(row =>
        <option key={row.id} value={row.id}>{row.name}</option>)}
    </Select></FormField>
    <FormError>{mutation.error ? t('categorySaveError') : ''}</FormError>
    <div className="flex justify-end gap-3">
      <button className="admin-button admin-button-secondary" disabled={mutation.isPending}
        onClick={archive} type="button">
        {t('archive')}</button>
    </div>
  </fieldset>
}

/**
 * The skill categories. A name saves when it is left
 * (docs/standards/design-system.md → "Settings save as they change"), over the
 * revision it was read at; one renamed meanwhile by somebody else is refused
 * and the line says so. **Add category** makes one; **Archive** keeps its
 * button, because it moves the category's skills.
 */
export const SkillCategoriesDialog = ({ categories,
  onClose }: { categories: PlatformSkillCategoryRecord[]; onClose: () => void }) => {
  const { t } = useTranslation('platformSkills'), { t: commonT } = useTranslation('common')
  const mutation = usePlatformSkillMutation(), renaming = usePlatformSkillMutation(), [name, setName] = useState('')
  const [refusal, setRefusal] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | undefined>()
  const autosave = useAutosave<Record<string, { name: string; revision: number }>>(async (patch) => {
    for (const [id, rename] of Object.entries(patch)) {
      await renaming.mutateAsync({ method: 'patch', path: `/api/v1/agents/platform-skills/categories/${id}`, result: 'category',
        body: { name: rename.name, revision: rename.revision, archive: false } })
    }
  }, (_patch, failure) => setRefusal(failure instanceof ApiClientError && failure.status === 409
    ? commonT('autosave.conflict') : t('categorySaveError')))
  const rename: Rename = (category, next) => {
    setRefusal(null)
    autosave.save({ [category.id]: { name: next, revision: category.revision } })
  }
  return <Dialog onClose={onClose} open title={t('manageCategories')}>
    <div className="grid gap-4 p-5">
      {categories.map(category => <CategoryRow categories={categories} category={category}
        key={`${category.id}:${category.revision}`} onRename={rename} />)}
      <SaveStatus error={refusal} onRetry={autosave.retry} state={autosave.state} />
      <form className="grid gap-3" noValidate onSubmit={event => {
        event.preventDefault()
        if (!name.trim()) {
          setNameError(commonT('required'))
          return
        }
        setNameError(undefined)
        void mutation.mutateAsync({ method: 'post', path: '/api/v1/agents/platform-skills/categories', result: 'category',
          body: { name: name.trim() } }).then(() => setName('')).catch(() => undefined)
      }}><FormField error={nameError} label={t('newCategory')}><Input maxLength={120} value={name}
        onChange={event => { setName(event.target.value); setNameError(undefined) }} /></FormField>
        <FormError>{mutation.error ? t('categorySaveError') : ''}</FormError>
        <button className="admin-button admin-button-primary justify-self-end" disabled={mutation.isPending} type="submit">
          {t('addCategory')}</button>
      </form>
      <button className="admin-button admin-button-secondary justify-self-end" onClick={onClose}
        type="button">{t('close')}</button>
    </div>
  </Dialog>
}
