import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { CatalogSourceSchema } from '@nessie/schemas'
import { useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { FormError } from '../../shared/FormActions'
import { SkillCatalogue } from './SkillCatalogue'
import { SkillSourceFooter } from './PublishedSkillReader'
import { platformSkillKeys } from '../../../facades/platform-skills/keys'

const Preview = z.object({ commit: z.string(), appsCount: z.number(), skills: z.array(z.object({ slug: z.string(),
  name: z.string(), description: z.string(), category: z.string(), origin: z.enum(['nessie', 'community']),
    source: CatalogSourceSchema })) })
type Candidate = z.infer<typeof Preview>['skills'][number]
export const SkillImportDialog = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('platformSkills'), api = useApiClient(), queries = useQueryClient()
  const [commit, setCommit] = useState(''), [pending, setPending] = useState(false), [error, setError] = useState('')
  const [preview, setPreview] = useState<z.infer<typeof Preview> | null>(null)
  const [selected, setSelected] = useState<string[]>([]), [opened, setOpened] = useState<Candidate | null>(null)
  const view = async () => {
    setPending(true); setError('')
    try {
      const result = await api.post<z.infer<typeof Preview>>('/api/v1/agents/platform-skills/import/preview', { commit },
        undefined, Preview)
      setPreview(result); setSelected(result.skills.map(skill => skill.slug))
    } catch { setError(t('importError')) } finally { setPending(false) }
  }
  const save = async () => {
    if (!preview) return
    setPending(true); setError('')
    try {
      await api.post('/api/v1/agents/platform-skills/import', { commit: preview.commit, slugs: selected })
      await queries.invalidateQueries({ queryKey: platformSkillKeys.all }); onClose()
    } catch { setError(t('importError')) } finally { setPending(false) }
  }
  return <Dialog onClose={onClose} open title={t('importSkills')}>
    <div className="grid gap-4 p-5">
      <p className="text-sm text-[color:var(--tx2)]">{t('importHelp')}</p>
      <FormField label={t('importCommit')}><Input maxLength={40} mono value={commit} onChange={event => {
        setCommit(event.target.value); setPreview(null); setOpened(null)
      }} /></FormField>
      {preview ? <SkillCatalogue rows={preview.skills.map(skill => ({ ...skill, id: skill.slug }))}
        onOpen={setOpened} renderControl={{ header: t('includeSkill'), render: skill =>
          <label className="flex min-h-11 items-center gap-2">
            <input checked={selected.includes(skill.slug)} onChange={event => setSelected(current =>
              event.target.checked ? [...current, skill.slug] : current.filter(slug => slug !== skill.slug))}
            type="checkbox" />{t('includeSkill')}</label> }} /> : null}
      {opened ? <SkillSourceFooter source={opened.source} /> : null}
      <FormError>{error}</FormError>
      <div className="flex flex-wrap justify-end gap-3">
        <button className="admin-button admin-button-secondary" onClick={onClose} type="button">{t('cancel')}</button>
        <button className="admin-button admin-button-primary" disabled={pending || (preview
          ? selected.length === 0 : !/^[a-f0-9]{40}$/u.test(commit))}
          onClick={() => void (preview ? save() : view())} type="button">{t(pending ? 'loading' : preview
            ? 'importDrafts' : 'previewImport')}</button>
      </div>
    </div>
  </Dialog>
}
