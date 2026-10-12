import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformSkill } from '@nessie/schemas'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'
import { FormError } from '../../shared/FormActions'
import { formErrorMessage } from '../../../facades/forms/form-errors'

export type SkillDetailsInput = { name: string; description: string; category: string }

export const SkillDetailsDialog = ({ skill, categories, onClose, onSave, pending, errorMessage }: {
  skill?: PlatformSkill
  categories: string[]
  onClose: () => void
  onSave: (input: SkillDetailsInput) => Promise<void>
  pending: boolean
  errorMessage?: (error: unknown) => string
}) => {
  const { t } = useTranslation('platformSkills')
  const categoryListId = useId()
  const [name, setName] = useState(skill?.name ?? '')
  const [description, setDescription] = useState(skill?.description ?? '')
  const [category, setCategory] = useState(skill?.category ?? t('defaultCategory'))
  const [error, setError] = useState('')
  return <Dialog onClose={onClose} open title={t(skill ? 'details' : 'newSkill')}>
    <form className="grid gap-5 p-5" onSubmit={(event) => {
      event.preventDefault()
      setError('')
      void onSave({ name: name.trim(), description: description.trim(), category: category.trim() })
        .catch((failure) => setError(errorMessage?.(failure) ?? formErrorMessage(failure, t('saveError'))))
    }}>
      <FormField label={t('name')}><Input maxLength={120} onChange={(event) => setName(event.target.value)}
        required value={name} /></FormField>
      <FormField label={t('description')}><Textarea maxLength={600}
        onChange={(event) => setDescription(event.target.value)} required rows={3} value={description} /></FormField>
      <FormField label={t('category')}><Input list={categoryListId} maxLength={120}
        onChange={(event) => setCategory(event.target.value)} required value={category} /></FormField>
      <datalist id={categoryListId}>{categories.map((item) => <option key={item} value={item} />)}</datalist>
      <FormError>{error}</FormError>
      <div className="flex justify-end gap-3">
        <button className="admin-button admin-button-secondary" onClick={onClose} type="button">{t('cancel')}</button>
        <button className="admin-button admin-button-primary" disabled={pending} type="submit">
          {t(pending ? 'saving' : skill ? 'saveDetails' : 'writeInstructions')}
        </button>
      </div>
    </form>
  </Dialog>
}
