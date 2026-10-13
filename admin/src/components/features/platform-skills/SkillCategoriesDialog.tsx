import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformSkillCategoryRecord } from '@nessie/schemas'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { FormError } from '../../shared/FormActions'
import { usePlatformSkillMutation } from '../../../facades/platform-skills/hooks'

const CategoryRow = ({ category, categories }: {
  category: PlatformSkillCategoryRecord; categories: PlatformSkillCategoryRecord[];
}) => {
  const { t } = useTranslation('platformSkills'), mutation = usePlatformSkillMutation()
  const [name, setName] = useState(category.name), [moveToCategoryId, setDestination] = useState('')
  const save = (archive: boolean) => void mutation.mutateAsync({ method: 'patch',
    path: `/api/platform-skills/categories/${category.id}`, result: 'category',
    body: { name, revision: category.revision, archive, ...(moveToCategoryId ? { moveToCategoryId } : {}) },
  }).catch(() => undefined)
  return <fieldset aria-label={category.name} className="grid gap-3 border-b border-[color:var(--sep)] py-4">
    <FormField label={t('name')}><Input maxLength={120} value={name}
      onChange={event => setName(event.target.value)} /></FormField>
    <FormField label={t('moveBeforeArchive')}><Select value={moveToCategoryId}
      onChange={event => setDestination(event.target.value)}>
      <option value="">{t('emptyCategoryOnly')}</option>{categories.filter(row => row.id !== category.id).map(row =>
        <option key={row.id} value={row.id}>{row.name}</option>)}
    </Select></FormField>
    <FormError>{mutation.error ? t('categorySaveError') : ''}</FormError>
    <div className="flex justify-end gap-3">
      <button className="admin-button admin-button-secondary" disabled={mutation.isPending}
        onClick={() => save(true)} type="button">
        {t('archive')}</button>
      <button className="admin-button admin-button-primary" disabled={mutation.isPending || !name.trim()
        || name === category.name}
        onClick={() => save(false)} type="button">{t('saveDetails')}</button>
    </div>
  </fieldset>
}

export const SkillCategoriesDialog = ({ categories,
  onClose }: { categories: PlatformSkillCategoryRecord[]; onClose: () => void }) => {
  const { t } = useTranslation('platformSkills'), mutation = usePlatformSkillMutation(), [name, setName] = useState('')
  return <Dialog onClose={onClose} open title={t('manageCategories')}>
    <div className="grid gap-4 p-5">
      {categories.map(category => <CategoryRow categories={categories} category={category} key={`${category.id}:${category.revision}`} />)}
      <form className="grid gap-3" onSubmit={event => {
        event.preventDefault()
        void mutation.mutateAsync({ method: 'post', path: '/api/platform-skills/categories', result: 'category',
          body: { name: name.trim() } }).then(() => setName('')).catch(() => undefined)
      }}><FormField label={t('newCategory')}><Input maxLength={120} value={name}
        onChange={event => setName(event.target.value)} required /></FormField>
        <FormError>{mutation.error ? t('categorySaveError') : ''}</FormError>
        <button className="admin-button admin-button-primary justify-self-end" disabled={mutation.isPending
          || !name.trim()} type="submit">
          {t('addCategory')}</button>
      </form>
      <button className="admin-button admin-button-secondary justify-self-end" onClick={onClose}
        type="button">{t('close')}</button>
    </div>
  </Dialog>
}
