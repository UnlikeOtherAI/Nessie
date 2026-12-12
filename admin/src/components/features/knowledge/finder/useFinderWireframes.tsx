import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCreateKnowledgePage, type KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { starterWireframe } from '@nessie/schemas'

export const useFinderWireframes = (spaceId: string | undefined, onCreated: (page: KnowledgePageRecord) => void) => {
  const { t } = useTranslation('knowledgeContent')
  const [parent, setParent] = useState<string | null | undefined>(undefined)
  const [title, setTitle] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const create = useCreateKnowledgePage(spaceId)
  const close = () => setParent(undefined)
  return {
    openCreate: (parentPageId: string | null) => { setTitle(''); create.reset(); setParent(parentPageId) },
    dialog: parent !== undefined ? <Dialog open onClose={close} title={t('wireframe.new')}
      dismissDisabled={create.isPending} initialFocusRef={inputRef}>
      <form className="grid gap-4 pt-3" data-testid="wireframe-create-dialog" onSubmit={event => {
        event.preventDefault()
        if (!title.trim() || create.isPending) return
        const content = starterWireframe({ title: title.trim(), home: t('wireframe.home'),
          about: t('wireframe.about'), footer: t('wireframe.footer') })
        create.mutate({ title: title.trim(), kind: 'package', parentPageId: parent, body: JSON.stringify(content) },
          { onSuccess: page => { close(); onCreated(page) },
            // The form keeps its values and shows its own inline refusal below.
            onError: () => undefined })
      }}>
        <FormField label={t('wireframe.title')}><Input ref={inputRef} value={title}
          onChange={event => setTitle(event.target.value)} /></FormField>
        {create.isError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">{t('wireframe.createError')}</p> : null}
        <div className="flex justify-end gap-2">
          <button className="admin-button admin-button-secondary" type="button" disabled={create.isPending}
            onClick={close}>{t('wireframe.cancel')}</button>
          <button className="admin-button admin-button-primary" type="submit" disabled={!title.trim() || create.isPending}>
            {t('wireframe.create')}
          </button>
        </div>
      </form>
    </Dialog> : null,
  }
}
