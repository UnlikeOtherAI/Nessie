import { useSkillImport } from './useSkillImport'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { FormError } from '../../shared/FormActions'
import { SkillCatalogue } from './SkillCatalogue'
import { SkillSourceFooter } from './PublishedSkillReader'
export const SkillImportDialog = ({ onClose }: { onClose: () => void }) => {
  const { t, commit, update, preview, pending, error, selected, setSelected, opened, setOpened, view, save }
    = useSkillImport(onClose)
  return <Dialog onClose={onClose} open title={t('importSkills')}>
    <div className="grid gap-4 p-5">
      <p className="text-sm text-[color:var(--tx2)]">{t('importHelp')}</p>
      <FormField label={t('importCommit')}><Input maxLength={40} mono value={commit} onChange={event => {
        update(event.target.value)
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
